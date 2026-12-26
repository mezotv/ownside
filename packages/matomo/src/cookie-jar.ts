import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { sha1Hex } from "@ownside/core/digests";

import { reportError } from "./page.js";
import type { Settings } from "./settings.js";
import type { Label } from "./types.js";
import { encode } from "./url.js";

export const consentCookie = "mtm_consent";
export const cookieConsentCookie = "mtm_cookie_consent";
export const consentRemovedCookie = "mtm_consent_removed";
export const measurementCookie = "mtm_measurement_consent";

/** Tell if the browser holds a cookie, also while cookies are disabled. */
export const isStored = (name: string) => readCookie(name) !== undefined;

/** Every path whose cookies this page can see. */
const cookiePaths = (pathname: string) => {
  const parts = pathname.split("/").filter(Boolean);
  const paths = parts.map(
    (_, index) => `/${parts.slice(0, index + 1).join("/")}`
  );
  return ["/", ...paths.flatMap((path) => [path, `${path}/`])];
};

const removal = -36 * 3_600_000;

export class CookieJar {
  readonly #settings: Settings;
  readonly #signal: AbortSignal;
  readonly #owned = ["id", "ses", "cvar", "ref"];
  #hash = "";
  #domain: string | undefined;
  #path: string | undefined;
  disabled = false;
  prefix = "_pk_";
  sameSite = "Lax";
  secure = false;

  /** After the signal aborts, the jar only reads and deletes. */
  constructor(settings: Settings, signal: AbortSignal) {
    this.#settings = settings;
    this.#signal = signal;
    this.#rehash();
  }

  #rehash() {
    const scope = `${this.#domain || this.#settings.domain}${this.#path || "/"}`;
    this.#hash = sha1Hex(scope).slice(0, 4);
  }

  get domain() {
    return this.#domain;
  }

  set domain(value: string | undefined) {
    this.#domain = value;
    this.#rehash();
  }

  get path() {
    return this.#path;
  }

  set path(value: string | undefined) {
    this.#path = value;
    this.#rehash();
  }

  get enabled() {
    return !this.disabled && navigator.cookieEnabled;
  }

  /** The full name of a cookie that belongs to this site and tracker. */
  nameOf(name: string) {
    return `${this.prefix}${name}.${this.#settings.siteId}.${this.#hash}`;
  }

  read(name: string) {
    return this.disabled && name !== consentRemovedCookie
      ? undefined
      : readCookie(name);
  }

  readOwn(name: string) {
    return this.read(this.nameOf(name));
  }

  write(
    name: string,
    value: Label,
    lifetime = 0,
    { domain = this.#domain, path = this.#path } = {}
  ) {
    if (
      this.#signal.aborted ||
      (this.disabled && name !== consentRemovedCookie)
    ) {
      return;
    }
    const attributes = [
      lifetime && `expires=${new Date(Date.now() + lifetime).toUTCString()}`,
      `path=${path || "/"}`,
      domain && `domain=${domain}`,
      this.secure && "secure",
      `SameSite=${this.sameSite}`,
    ];
    writeCookie(name, encode(value), attributes.filter(Boolean).join(";"));
    if (lifetime >= 0 && this.read(name) !== String(value)) {
      reportError(
        `Matomo could not store the cookie "${name}". Check the cookie domain and path.`
      );
    }
  }

  writeOwn(name: string, value: Label, lifetime?: number) {
    this.write(this.nameOf(name), value, lifetime);
  }

  /** Expire a cookie. This also works while cookies are disabled. */
  remove(name: string, { domain = this.#domain, path = this.#path } = {}) {
    const attributes = [
      `expires=${new Date(Date.now() + removal).toUTCString()}`,
      `path=${path || "/"}`,
      domain && `domain=${domain}`,
      "SameSite=Lax",
    ];
    writeCookie(name, "", attributes.filter(Boolean).join(";"));
  }

  /** Include a cookie that a plugin stores in the next cleanup. */
  own(name: string) {
    this.#owned.push(name);
  }

  removeOwned() {
    for (const name of this.#owned) {
      const full = this.nameOf(name);
      if (isStored(full)) {
        this.remove(full);
      }
    }
  }

  /**
   * Delete this site's cookies, also those that earlier pages stored with
   * another domain or path. Those end in another hash of the domain and path.
   */
  forgetOwned() {
    const { siteId } = this.#settings;
    if (!siteId) {
      return;
    }
    this.removeOwned();
    const starts = this.#owned.map(
      (name) => `${this.prefix}${name}.${siteId}.`
    );
    const names = cookieEntries()
      .map(([name]) => name)
      .filter((name) =>
        starts.some(
          (start) =>
            name.startsWith(start) &&
            /^[\da-f]{4}$/u.test(name.slice(start.length))
        )
      );
    const domains = cookieDomains(location.hostname).map(
      (domain) => `.${domain}`
    );
    for (const name of new Set(names)) {
      for (const path of cookiePaths(location.pathname)) {
        for (const domain of ["", ...domains]) {
          this.remove(name, { domain, path });
        }
      }
    }
  }

  canUse(domain: string) {
    const name = `${this.prefix}testcookie_domain`;
    this.write(name, "testvalue", 10_000, { domain, path: "/" });
    if (this.read(name) !== "testvalue") {
      return false;
    }
    this.write(name, "", removal, { domain, path: "/" });
    return true;
  }
}
