import { later } from "@ownside/core/client";

import type { CookieSettings } from "./engines.js";
import { topDomain } from "./engines.js";
import { storageKeys } from "./entries.js";
import type { Entries, EntryName } from "./entries.js";
import type { Requests } from "./http.js";
import type { Logger } from "./logger.js";
import { isUrl, withoutSlash } from "./settings.js";
import type { Store } from "./store.js";
import { isPresent, textOf } from "./values.js";
import type { Fields, Value } from "./values.js";

const context = "ConfigManager::";
const within = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);
const lastLabels = (host: string) => host.split(".").slice(-2).join(".");

/** A path belongs to the top domain, unless the cookies stay on this host. */
const serviceAddress = (endpoint: string, domain: string, ownHost: boolean) => {
  const { origin, port, protocol } = location;
  const base =
    ownHost || !domain
      ? origin
      : `${protocol}//${domain}${port ? `:${port}` : ""}`;
  return /^https?:\/\//iu.test(endpoint)
    ? endpoint
    : `${base}/${endpoint.replace(/^\//u, "")}`;
};

/** The address that sets cookies, and the cookie settings that fit it. */
export const cookieServiceSetup = (
  options: Fields,
  cookie: CookieSettings,
  logger: Logger
) => {
  if (options.useServerSideCookies !== true) {
    return;
  }
  const sameDomain = options.sameDomainCookiesOnly === true;
  const cookieDomain = (
    cookie.domain ?? textOf(options.setCookieDomain)
  )?.replace(/^\./u, "");
  const { hostname } = location;
  const domain = topDomain();
  const address = serviceAddress(
    textOf(options.dataServiceEndpoint) ?? "rsaRequest",
    domain,
    sameDomain ||
      (cookieDomain !== undefined && lastLabels(location.host) !== cookieDomain)
  );
  if (!isUrl(address)) {
    logger.error(
      `${context} The server side cookies functionality is disabled as the provided data server URL, "${address}" is invalid.`
    );
    return;
  }
  const url = withoutSlash(address);
  const service = new URL(url).hostname;
  if (sameDomain || !domain ? service !== hostname : !within(service, domain)) {
    logger.error(
      `${context} The data service host (${service}) cannot set cookies for the current webpage (${hostname}). Hence, the cookies will be set client-side instead of server-side.`
    );
    return;
  }
  const wanted = cookieDomain?.toLowerCase();
  if (
    !sameDomain &&
    wanted !== undefined &&
    (!within(service, wanted) ||
      !within(hostname, wanted) ||
      (domain && !within(wanted, domain)))
  ) {
    logger.error(
      `${context} The provided cookie domain (${wanted}) does not match the current webpage's domain (${hostname}). Hence, the cookies will be set client-side.`
    );
    return;
  }
  return {
    cookie:
      service === hostname
        ? cookie
        : { ...cookie, samesite: "None", secure: true },
    url,
  };
};

interface ServiceSetup {
  cookie: CookieSettings;
  logger: Logger;
  requests: Requests;
  signal: AbortSignal;
  store: Store;
  url: string;
  valueOf: (name: EntryName) => Entries[EntryName];
  workspaceId: Value;
}
const sameValue = (left: Value, right: Value) =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * Ask a server of the site to set the cookies, so that they last longer than
 * cookies from a script. The script sets each cookie that the server leaves out.
 */
export class CookieService {
  readonly #busy = new Set<EntryName>();
  #cancel: (() => void) | undefined;
  #reported = false;
  readonly #setup: ServiceSetup;
  #waiting = new Set<EntryName>();

  constructor(setup: ServiceSetup) {
    this.#setup = setup;
  }

  isBusy(name: EntryName) {
    return this.#busy.has(name);
  }

  save(name: EntryName) {
    this.#busy.add(name);
    this.#waiting.add(name);
    this.#cancel?.();
    this.#cancel = later(this.#setup.signal, 10, () => {
      const names = [...this.#waiting];
      this.#waiting = new Set();
      this.#send(names);
    });
  }

  async #send(names: EntryName[]) {
    const { cookie, logger, requests, signal, store, url, valueOf } =
      this.#setup;
    const before = new Map(
      names.map((name) => [
        name,
        { sent: valueOf(name), stored: store.get(storageKeys[name]) },
      ])
    );
    const cookies = names.map((name) => ({
      name: storageKeys[name],
      value: store.seal(valueOf(name)),
    }));
    const reply = await requests.send(url, {
      body: JSON.stringify({
        data: {
          cookies,
          options: {
            domain: cookie.domain,
            expires: cookie.expires,
            maxAge: cookie.maxage,
            path: cookie.path,
            sameSite: cookie.samesite,
            secure: cookie.secure,
          },
        },
        reqType: "setCookies",
        workspaceId: this.#setup.workspaceId,
      }),
      method: "POST",
      withCredentials: true,
    });
    for (const name of names) {
      this.#busy.delete(name);
    }
    if (signal.aborted) {
      return;
    }
    if (reply.status !== 200) {
      logger.error(
        `The server responded with status ${reply.status || undefined} while setting the cookies. As a fallback, the cookies will be set client side.`
      );
      for (const name of names) {
        store.set(storageKeys[name], valueOf(name));
      }
      return;
    }
    const missed: string[] = [];
    for (const [name, { sent, stored }] of before) {
      const key = storageKeys[name];
      const current = store.get(key);
      if (!sameValue(sent, current)) {
        if (sameValue(stored, current)) {
          missed.push(key);
        }
        if (!isPresent(stored) && !isPresent(current)) {
          logger.error(
            `The server failed to set the ${key} cookie. As a fallback, the cookies will be set client side.`
          );
        }
        store.set(key, valueOf(name));
      }
    }
    if (names.length > 1 && missed.length > 0 && !this.#reported) {
      this.#reported = true;
      logger.error(
        `The server did not set ${missed.length} of the ${names.length} cookies sent in one request: ${missed.join(", ")}. A fallback to set them client side was attempted. Check that the data service and any proxy preserve every "Set-Cookie" header, and that the cookie domain and SameSite/Secure attributes are valid.`
      );
    }
  }
}
