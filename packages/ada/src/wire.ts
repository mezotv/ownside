import { replyText } from "@ownside/core/request";
import { isFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Credentials } from "./session.js";

export interface Call {
  form?: FormData | undefined;
  headers?: Record<string, string> | undefined;
  json?: Fields | undefined;
  /** Finish the request after the page closes. */
  keepalive?: boolean | undefined;
  method?: "DELETE" | "GET" | "PATCH" | "POST" | undefined;
  /** The session cookie and refresh calls need credentials. */
  withCookies?: boolean | undefined;
  query?: Record<string, string> | undefined;
  timeout?: number | undefined;
}
export interface Answer {
  body: Value;
  /** The request never left the browser, so sending it again cannot duplicate it. */
  notSent?: boolean | undefined;
  ok: boolean;
  retryAfter?: string | undefined;
  /** Zero when no answer arrived. */
  status: number;
}

export const requestTimeout = 30_000;
/** The longest answer in bytes. A page of the history stays far below it. */
export const longestAnswer = 10_000_000;
const messages = /^message\/(?:chat|handoff_media)\//u;
// Calls that create a session cannot need one.
const open = /^(?:chatters\/|auth\/|client-config\/)$|^auth\//u;

const digits = (value: number) => String(Math.floor(value)).padStart(2, "0");
const zone = () => {
  const minutes = -new Date().getTimezoneOffset();
  const size = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${digits(size / 60)}:${digits(size % 60)}`;
};

const failed = (status = 0, body: Value = null): Answer => ({
  body,
  ok: false,
  status,
});

const send = async (url: string, call: Call, signal: AbortSignal) => {
  const headers = { ...call.headers };
  if (call.json) {
    headers["Content-Type"] = "application/json";
  }
  const limit = AbortSignal.any([
    signal,
    AbortSignal.timeout(call.timeout ?? requestTimeout),
  ]);
  try {
    const response = await fetch(url, {
      body: call.form ?? (call.json ? JSON.stringify(call.json) : null),
      credentials: call.withCookies ? "include" : "same-origin",
      headers,
      keepalive: call.keepalive ?? false,
      method: call.method ?? "GET",
      signal: limit,
    });
    const text = await replyText(response, longestAnswer, limit);
    if (text === undefined) {
      return failed();
    }
    const answer: Answer = {
      body: parseValue(text) ?? text,
      ok: response.ok,
      status: response.status,
    };
    const retryAfter = response.headers.get("Retry-After");
    return retryAfter === null ? answer : { ...answer, retryAfter };
  } catch {
    return failed();
  }
};

/** Read public JSON or text without credentials. */
export const readPublic = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { credentials: "omit", signal });
  if (!response.ok) {
    throw new Error(`Status ${response.status}`);
  }
  const text = await replyText(response, longestAnswer, signal);
  if (text === undefined) {
    throw new Error("The answer is too long.");
  }
  return text;
};

const refreshable = ({ body, status }: Answer) => {
  if (status !== 401 || !isFields(body)) {
    return false;
  }
  const detail = JSON.stringify(body);
  return /expired|refreshable":true|token/iu.test(detail);
};

export interface WireOptions {
  base: string;
  /** Exchange a token that ran out. Resolves to false when that is impossible. */
  renew: () => Promise<boolean>;
  session: () => Credentials | undefined;
  signal: AbortSignal;
  /** A token of the page for accounts that ask for a human check. An empty one is left out. */
  verify?: (() => Promise<string | undefined>) | undefined;
}

/** Calls to the service of an account. They answer with a status and never reject. */
export const createWire = ({
  base,
  renew,
  session,
  signal,
  verify,
}: WireOptions) => {
  const headers = () => {
    const current = session();
    const all = new Map([
      ["Pragma", "no-cache"],
      ["X-Ada-Request-Origin", "chat"],
      ["X-Client-GMT-Offset", zone()],
    ]);
    if (current) {
      all.set("Chatter-Token", current.token);
      if (current.sessionToken) {
        all.set("Session-Auth", current.sessionToken);
      }
      if (current.messagingToken) {
        all.set("Authorization", `Bearer ${current.messagingToken}`);
      }
    }
    return Object.fromEntries(all);
  };
  const expired = () => {
    const expiry = session()?.messagingTokenExpiresAt;
    return expiry !== undefined && expiry <= Date.now();
  };
  return {
    base,
    async call(path: string, call: Call = {}): Promise<Answer> {
      const query = call.query
        ? `?${new URLSearchParams(call.query).toString()}`
        : "";
      const url = `${base}${path}${query}`;
      const needsSession = !open.test(path);
      if (needsSession && !call.keepalive && expired()) {
        await renew();
      }
      // The visitor can refuse during the wait. The page must not make a token after that.
      if (signal.aborted) {
        return { ...failed(), notSent: true };
      }
      const extra: Record<string, string> = {};
      if (verify && messages.test(path)) {
        const token = await verify();
        if (token === undefined) {
          return { ...failed(), notSent: true };
        }
        if (token) {
          extra["X-Turnstile-Token"] = token;
        }
      }
      // The page may have withdrawn consent while the token was made.
      if (signal.aborted) {
        return { ...failed(), notSent: true };
      }
      const attempt = () =>
        send(
          url,
          { ...call, headers: { ...headers(), ...extra, ...call.headers } },
          signal
        );
      const answer = await attempt();
      if (needsSession && refreshable(answer) && (await renew())) {
        return attempt();
      }
      return answer;
    },
    signal,
  };
};
export type Wire = ReturnType<typeof createWire>;
