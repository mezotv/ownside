import { pause, quietly } from "@ownside/core/async";
import { readCookie } from "@ownside/core/cookies";
import { replyText } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { fieldsOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { build } from "./build.js";
import { cookieNames, readIdentityCookies } from "./cookies.js";
import { regionBase } from "./options.js";
import type { IntercomOptions } from "./options.js";
import { hiddenUrl, redactUrl } from "./settings.js";
import { sendTrace } from "./telemetry.js";

export interface Answer {
  /** The name that the service gives a file. */
  disposition?: string | undefined;
  ok: boolean;
  requestId?: string | undefined;
  status: number;
  text?: string;
  value: Value;
}

export interface SendOptions {
  /** Leave out who the visitor is. */
  anonymous?: boolean;
  /** Custom attributes that a ping adds to the person. */
  attributes?: Fields;
  /** The request is part of the trace of a message. */
  nested?: boolean;
  /** Send a span about this request afterwards, as Intercom does for messages. */
  traced?: boolean;
  internal?: string;
  /** Called with the full answer, also when the service refused the request. */
  onAnswer?: (answer: Answer) => void;
  /** Called when the service refused the request, or without an answer at all. */
  onFailure?: (answer: Answer | undefined) => void;
  keepalive?: boolean;
  /** Try again while the service does not know the visitor yet. */
  retryMissing?: boolean;
  timeout?: number;
  withoutUser?: boolean;
}

/** A request with its answer, for a visitor who shares a recording. */
export interface Exchange {
  body: string;
  headers: Record<string, string>;
  received: Headers;
  started: number;
  status: number;
  text: string;
  url: string;
}
export interface RealtimeMessage {
  direction: "receive" | "send";
  name: string;
  source: "ably" | "nexus";
  value: Value;
}
export interface Watcher {
  exchange: (exchange: Exchange) => void;
  message: (message: RealtimeMessage) => void;
}

/** The most that an answer of the service may hold, in bytes. */
const longestAnswer = 10_000_000;

/** Read an answer. One that is too long counts as a failure of the network. */
const textIn = async (response: Response, signal: AbortSignal) => {
  const text = await replyText(response, longestAnswer, signal);
  signal.throwIfAborted();
  if (text === undefined) {
    throw new Error("The answer of Intercom is too long");
  }
  return text;
};

const encode = (fields: Fields) => {
  const pairs: string[] = [];
  for (const [name, value] of Object.entries(fields)) {
    const key = encodeURIComponent(name);
    if (Array.isArray(value)) {
      pairs.push(
        ...value.map((item) => `${key}[]=${encodeURIComponent(String(item))}`)
      );
    } else {
      pairs.push(`${key}=${encodeURIComponent(String(value))}`);
    }
  }
  return pairs.join("&");
};

const mobile = /Android|iPad|iPhone|iPod|Mobile|Windows Phone/u;
export const isMobile = () => mobile.test(navigator.userAgent);

/** Hosts that take over when a network blocks the regular API host. */
const failoverBase = (appId: string, base: string) => {
  const region = /\.(?<region>eu|au)\./u.exec(base)?.groups?.region;
  return `https://${appId}${region ? `.${region}` : ""}.messenger.intercom-chat.com`;
};

export interface SessionState {
  activeCompany: string | undefined;
  anonymousId: string | undefined;
  anonymousSession: string | undefined;
  identity: Fields;
  /** The workspace does not want to know which page the visitor sees. */
  hidesPage: boolean;
  /** How the visitor talks with the bot, for the trace of a message. */
  interaction: string | undefined;
  settings: Fields;
  /** Requests are timed once the messenger has been open for a moment. */
  tracing: boolean;
}

/** Add the fields that Intercom expects on each request, and post the request. */
export const createSession = (
  options: IntercomOptions,
  signal: AbortSignal,
  /** Ends when the visitor withdraws consent. Last reports outlive a shutdown. */
  permission: AbortSignal = signal
) => {
  const { appId } = options;
  const stored = readIdentityCookies(appId);
  const id = crypto.randomUUID();
  const state: SessionState = {
    activeCompany: undefined,
    anonymousId: stored.anonymousId,
    anonymousSession: stored.anonymousSession,
    hidesPage: false,
    identity: {},
    interaction: "unknown",
    settings: options.settings ?? {},
    tracing: false,
  };
  let watcher: Watcher | undefined;
  const base = () =>
    options.apiBase ??
    textOf(state.settings.api_base) ??
    regionBase(options.region);

  const common = (
    {
      anonymous = false,
      attributes,
      internal = "",
      withoutUser = false,
    }: SendOptions,
    params: Fields
  ): Fields => {
    const { settings } = state;
    const {
      email,
      intercom_user_jwt: jwt,
      user_hash,
      user_id,
    } = state.identity;
    const device = readCookie(cookieNames(appId).device);
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const user = {
      email,
      user_id,
      user_hash,
      anonymous_id: state.anonymousId,
      intercom_user_jwt: jwt,
      ...attributes,
    };
    const { referer, ...rest } = params;
    const place = textOf(referer) ?? window.location.href;
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    return {
      app_id: appId,
      v: 3,
      g: build,
      s: anonymous ? undefined : id,
      ...(state.hidesPage ? null : { r: redactUrl(document.referrer) }),
      platform: isMobile() ? "mobile_web" : "web",
      installation_type: textOf(settings.installation_type) ?? "js-snippet",
      installation_version: textOf(settings.installation_version),
      "Idempotency-Key": crypto.randomUUID().replaceAll("-", "").slice(0, 16),
      internal,
      is_intersection_booted: false,
      ...(state.hidesPage
        ? null
        : { page_title: textOf(settings.page_title) ?? document.title }),
      user_active_company_id: anonymous ? undefined : state.activeCompany,
      ...(settings.messenger_environment
        ? { messenger_environment: settings.messenger_environment }
        : null),
      ...(settings.messenger_style_id
        ? { messenger_style_id: settings.messenger_style_id }
        : null),
      ...(withoutUser
        ? null
        : { user_data: JSON.stringify(anonymous ? {} : user) }),
      ...rest,
      referer: state.hidesPage ? hiddenUrl(redactUrl(place)) : redactUrl(place),
      ...(state.anonymousSession && !anonymous
        ? { anonymous_session: state.anonymousSession }
        : null),
      ...(device ? { device_identifier: device } : null),
    };
  };

  const post = async (
    url: string,
    body: string,
    { keepalive = false, nested = true, timeout, traced = false }: SendOptions
  ): Promise<Answer> => {
    const started = performance.now();
    const startedAt = Date.now();
    const { tracing } = state;
    const lifetime = AbortSignal.any([
      keepalive ? permission : signal,
      ...(timeout ? [AbortSignal.timeout(timeout)] : []),
    ]);
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(traced ? { "X-CONTINUE-INTERCOM-TRACE": "true" } : null),
    };
    const response = await fetch(url, {
      body,
      credentials: "include",
      headers,
      keepalive,
      method: "POST",
      signal: lifetime,
    });
    const text = await textIn(response, lifetime);
    const requestId = response.headers.get("x-request-id") ?? undefined;
    watcher?.exchange({
      body,
      headers,
      received: response.headers,
      started: startedAt,
      status: response.status,
      text,
      url,
    });
    if (traced && tracing) {
      sendTrace(signal, {
        appId,
        base: base(),
        ended: performance.now(),
        interaction: state.interaction,
        nested,
        requestId,
        started,
        status: response.status,
        statusText: response.statusText,
        url,
      });
    }
    return {
      disposition: response.headers.get("content-disposition") ?? undefined,
      ok: response.ok,
      requestId,
      status: response.status,
      text,
      value: parseValue(text || "null"),
    };
  };

  /** Post to a path of the messenger API. It rejects on a network failure. */
  const send = async (
    path: string,
    params: Fields = {},
    settings: SendOptions = {}
  ) => {
    const url = `${base()}${/^\/(?:apps|rtm)\//u.test(path) ? "" : "/messenger/web"}${path}`;
    const body = encode(common(settings, params));
    let answer = await post(url, body, settings);
    for (
      let tries = 0;
      settings.retryMissing && answer.status === 404 && tries < 3;
      tries += 1
    ) {
      // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before.
      await pause(signal, 300 * 2 ** tries);
      // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before.
      answer = await post(url, body, settings);
    }
    return answer;
  };

  return {
    appId,
    base,
    /** Send while the page unloads. */
    beacon: (path: string, params: Fields, settings: SendOptions = {}) =>
      tryBeacon(
        `${base()}/messenger/web${path}`,
        new Blob([encode(common(settings, params))], {
          type: "application/x-www-form-urlencoded",
        })
      ),
    id,
    /** Post a ping, and use the second host when the first is unreachable. */
    async ping(params: Fields, settings: SendOptions) {
      try {
        return await send("/ping", params, settings);
      } catch (error) {
        if (signal.aborted) {
          throw error;
        }
        const next = { ...params, api_base_failover: true };
        return await post(
          `${failoverBase(appId, base())}/messenger/web/ping`,
          encode(common(settings, next)),
          settings
        );
      }
    },
    /** Post and read the answer as a record. A failure gives undefined. */
    async read(path: string, params: Fields = {}, settings: SendOptions = {}) {
      const answer = await quietly(send(path, params, settings));
      if (answer) {
        settings.onAnswer?.(answer);
      }
      if (!answer?.ok) {
        settings.onFailure?.(answer);
        return;
      }
      return fieldsOf(answer.value);
    },
    send,
    /** Post a file. The common fields follow the given ones. */
    async sendForm(
      path: string,
      form: FormData,
      cancel: AbortSignal
    ): Promise<Answer> {
      const fields = common({}, {});
      for (const [name, value] of Object.entries(fields)) {
        if (value !== undefined) {
          form.append(name, String(value));
        }
      }
      const lifetime = AbortSignal.any([signal, cancel]);
      const response = await fetch(`${base()}/messenger/web${path}`, {
        body: form,
        credentials: "include",
        method: "POST",
        signal: lifetime,
      });
      return {
        ok: response.ok,
        status: response.status,
        value: parseValue((await textIn(response, lifetime)) || "null"),
      };
    },
    state,
    /** Follow requests and realtime messages, or stop doing that. */
    watch(next?: Watcher) {
      watcher = next;
    },
    /** Pass on a realtime message to whoever follows them. */
    witness: (message: RealtimeMessage) => watcher?.message(message),
  };
};

export type Session = ReturnType<typeof createSession>;
