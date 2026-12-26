import { pause } from "@ownside/core/async";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { RetryPolicy, ZendeskConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { KilledError } from "./killed-error.js";
import { ServiceError } from "./service-error.js";
import { bodyOf, version } from "./wire.js";

/** How the visitor proves who they are. */
export interface Credentials {
  userId?: string | undefined;
  sessionToken?: string | undefined;
  jwt?: string | undefined;
  externalId?: string | undefined;
  /** The page's own server holds the session and passes requests on. */
  viaPage?: boolean | undefined;
}
export interface Call {
  /** Address below the messaging application, or a full path below the host. */
  path: string;
  method?: "DELETE" | "GET" | "POST" | "PUT" | undefined;
  query?: Record<string, string> | undefined;
  body?: Fields | undefined;
  form?: FormData | undefined;
  /** Set for services of the account that are not part of the application. */
  hosted?: boolean | undefined;
  accept?: string | undefined;
  /** Name of the protected action, which may need a solved challenge. */
  protects?: string | undefined;
  keepalive?: boolean | undefined;
}
export interface Answer {
  data: Fields;
  text: string;
  headers: Headers;
}
export interface Recovery {
  /** Ask the page for a new token. */
  refresh?: () => Promise<void>;
  login?: () => Promise<void>;
  logout: () => void;
}
export interface RestSetup {
  config: ZendeskConfig;
  credentials: () => Credentials;
  identity: Identity;
  policy: () => RetryPolicy;
  recovery: () => Recovery;
  signal: AbortSignal;
  /** The service told this page to stop. */
  onKill: () => void;
  challenge: (action: string) => Promise<string | undefined>;
}

/** Asking again cannot help with a file that is too large or not allowed. */
const hopeless = new Set([413, 415]);
const headersOf = (
  config: ZendeskConfig,
  identity: Identity,
  credentials: Credentials,
  call: Call,
  token: string | undefined
) => {
  const { jwt, sessionToken, userId } = credentials;
  const headers = new Headers({
    Accept: call.accept ?? "application/json",
    "x-smooch-appid": config.appId,
    "x-smooch-clientid": identity.clientId,
    "x-smooch-sdk": `web/zendesk/1.0.0+sha.${version}`,
    "x-zendesk-integrationid": config.integrationId,
    "x-zendesk-userid": userId ?? "",
  });
  if (jwt) {
    headers.set("Authorization", `Bearer ${jwt}`);
  } else if (userId && sessionToken) {
    headers.set("Authorization", `Basic ${btoa(`${userId}:${sessionToken}`)}`);
  }
  if (token) {
    headers.set("x-zendesk-captcha-token", token);
  }
  if (!call.form) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
};

type Remedy = "network" | "login" | "token";
const remedyFor = (error: Error, login: boolean): Remedy => {
  if (!(error instanceof ServiceError)) {
    return "network";
  }
  const { status } = error;
  if (status === 401 || (login && status >= 400 && status < 500)) {
    return "token";
  }
  return status === 403 ? "login" : "network";
};

/** Do what may let the next attempt pass. False when nothing can. */
const mend = async (remedy: Remedy, recovery: Recovery, recover: boolean) => {
  if (remedy === "network") {
    return true;
  }
  const repair = remedy === "token" ? recovery.refresh : recovery.login;
  if (!repair || !recover) {
    return false;
  }
  try {
    await repair();
    return true;
  } catch {
    return false;
  }
};

/** Requests to the messaging service, with the vendor's recovery rules. */
export const createRest = (setup: RestSetup) => {
  const { config, identity, signal } = setup;
  const service = config.service.endsWith("/sdk")
    ? config.service
    : `${config.service}/sdk`;
  const base = config.service.replace(/\/sc\/sdk$/u, "");
  const addressOf = (call: Call, { viaPage }: Credentials) => {
    const url = new URL(
      call.hosted
        ? `${base}${call.path}`
        : `${service}/v2/apps/${config.appId}${call.path}`
    );
    for (const [name, value] of Object.entries(call.query ?? {})) {
      url.searchParams.set(name, value);
    }
    return viaPage
      ? `${location.origin}${url.pathname}${url.search}`
      : url.href;
  };
  const once = async (call: Call, token?: string): Promise<Answer> => {
    const credentials = setup.credentials();
    const { body, form, keepalive = false, method = "GET" } = call;
    const response = await fetch(addressOf(call, credentials), {
      body: form ?? (body ? JSON.stringify(body) : null),
      headers: headersOf(config, identity, credentials, call, token),
      keepalive,
      method,
      signal,
      ...(credentials.viaPage && { credentials: "include" }),
    });
    if (response.headers.has("x-zendesk-killswitch")) {
      setup.onKill();
      throw new KilledError("Zendesk stopped this messenger");
    }
    const text = await bodyOf(response, signal);
    const data = parseFields(text) ?? {};
    if (!response.ok) {
      const { code, description } = fieldsOf(data.error);
      throw new ServiceError(
        response.status,
        textOf(code) ?? "",
        textOf(description) ?? "Unknown error"
      );
    }
    return { data, headers: response.headers, text };
  };

  const final = (error: Error) =>
    signal.aborted ||
    error instanceof KilledError ||
    (error instanceof ServiceError &&
      (hopeless.has(error.status) ||
        error.code === "captcha_verification_failed"));
  const send = async (call: Call, recover = true): Promise<Answer> => {
    const { delay, longest, multiplier, retries } = setup.policy();
    const left = { login: retries, network: retries, token: retries };
    const login = call.path === "/login";
    const token = call.protects
      ? await setup.challenge(call.protects)
      : undefined;
    for (let attempt = 0; ; attempt += 1) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- Each attempt depends on the last one.
        return await once(call, token);
      } catch (error) {
        const failure =
          error instanceof Error ? error : new Error(String(error));
        if (final(failure)) {
          throw failure;
        }
        const recovery = setup.recovery();
        const status = failure instanceof ServiceError ? failure.status : 0;
        if (login && (status === 400 || status === 409)) {
          recovery.logout();
          throw failure;
        }
        const busy = status === 429 || status === 500;
        const remedy = remedyFor(failure, login);
        left[remedy] = Math.min(left[remedy], busy ? Infinity : 3) - 1;
        // oxlint-disable-next-line no-await-in-loop -- The next attempt needs the repaired session.
        if (!(await mend(remedy, recovery, recover))) {
          left[remedy] = 0;
        }
        if (left[remedy] <= 0) {
          if (remedy !== "network" && recover) {
            recovery.logout();
          }
          throw failure;
        }
        // oxlint-disable-next-line no-await-in-loop -- Attempts wait for each other on purpose.
        await pause(
          signal,
          busy
            ? Math.random() * Math.min(longest, delay * multiplier ** attempt)
            : 500
        );
      }
    }
  };
  return {
    base,
    /** Send once, without recovery. */
    once,
    send,
    get service() {
      return service;
    },
  };
};
export type Rest = ReturnType<typeof createRest>;
