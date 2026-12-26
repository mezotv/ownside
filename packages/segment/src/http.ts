import {
  fieldsOf,
  isCallable,
  isNumber,
  isText,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import { NonRetryableError } from "./non-retryable.js";
import { RateLimitError } from "./rate-limit.js";

type Behavior = "drop" | "retry";
export interface RateLimits {
  /** Total waiting time in seconds after which a batch is discarded. */
  maxRateLimitDuration?: number;
  maxRetryCount?: number;
  /** Longest accepted Retry-After value in seconds. */
  maxRetryInterval?: number;
}
export interface BackoffLimits {
  baseBackoffInterval?: number;
  default4xxBehavior?: Behavior;
  default5xxBehavior?: Behavior;
  jitterPercent?: number;
  maxBackoffInterval?: number;
  maxRetryCount?: number;
  maxTotalBackoffDuration?: number;
  statusCodeOverrides?: Record<string, Behavior>;
}
/** How the client reacts to rejected requests. Every value has a safe range. */
export interface HttpOptions {
  backoffConfig?: BackoffLimits;
  rateLimitConfig?: RateLimits;
}
export type HttpPolicy = ReturnType<typeof createPolicy>;

const statuses = {
  408: "retry",
  410: "retry",
  429: "retry",
  460: "retry",
  501: "drop",
  505: "drop",
  511: "drop",
} satisfies Record<string, Behavior>;

const clamp = (value: Value, standard: number, low: number, high: number) =>
  Math.min(Math.max(isNumber(value) ? value : standard, low), high);
const behavior = (value: Value, standard: Behavior): Behavior =>
  value === "drop" || value === "retry" ? value : standard;

/** Combine the options of the page with those of the account, which win. */
export const createPolicy = (page: Fields, account: Fields) => {
  const limits = {
    ...fieldsOf(page.rateLimitConfig),
    ...fieldsOf(account.rateLimitConfig),
  };
  const own = fieldsOf(page.backoffConfig);
  const theirs = fieldsOf(account.backoffConfig);
  const backoff = { ...own, ...theirs };
  const overrides = Object.entries({
    ...fieldsOf(own.statusCodeOverrides),
    ...fieldsOf(theirs.statusCodeOverrides),
  }).map<[string, Behavior]>(([status, value]) => [
    status,
    behavior(value, "drop"),
  ]);
  return {
    base: clamp(backoff.baseBackoffInterval, 0.5, 0.1, 300) * 1000,
    clientError: behavior(backoff.default4xxBehavior, "drop"),
    jitter: clamp(backoff.jitterPercent, 10, 0, 100) / 100,
    longest: clamp(backoff.maxBackoffInterval, 60, 0.1, 86_400) * 1000,
    rateLimits: clamp(limits.maxRetryCount, 10, 0, 100),
    retries: clamp(backoff.maxRetryCount, 10, 0, 100),
    retryAfter: clamp(limits.maxRetryInterval, 300, 0.1, 86_400),
    serverError: behavior(backoff.default5xxBehavior, "retry"),
    statuses: new Map<string, Behavior>([
      ...Object.entries(statuses),
      ...overrides,
    ]),
    totalBackoff:
      clamp(backoff.maxTotalBackoffDuration, 43_200, 60, 604_800) * 1000,
    totalRateLimit:
      clamp(limits.maxRateLimitDuration, 43_200, 10, 86_400) * 1000,
  };
};

/** The wait before one attempt, with some jitter so that tabs spread out. */
export const backoffDelay = (attempt: number, policy: HttpPolicy) => {
  const delay = Math.min(policy.base * 2 ** (attempt - 1), policy.longest);
  return Math.max(0, delay * (1 + 2 * (Math.random() - 0.5) * policy.jitter));
};

/** Turn a rejected response into the error that decides what happens next. */
export const responseError = (response: Response, policy: HttpPolicy) => {
  const { headers, status } = response;
  if (status < 400) {
    return;
  }
  const standard = status >= 500 ? policy.serverError : policy.clientError;
  if ((policy.statuses.get(String(status)) ?? standard) === "drop") {
    return new NonRetryableError(status);
  }
  const wait = Math.trunc(Number(headers.get("Retry-After") || Number.NaN));
  return status === 429 && !Number.isNaN(wait)
    ? new RateLimitError(
        status,
        Math.max(0, Math.min(wait, policy.retryAfter)) * 1000
      )
    : new Error(`Retryable error: ${status}`);
};

const credentials = new Set<Value>(["include", "omit", "same-origin"]);
const priorities = new Set<Value>(["auto", "high", "low"]);

type HeaderBuilder = () => Record<string, string>;
export interface RequestOptions {
  credentials?: RequestCredentials;
  /** Extra headers, or a function that builds them for each request. */
  headers?: Record<string, string> | HeaderBuilder;
  keepalive?: boolean;
  priority?: "auto" | "high" | "low";
}
/** Post JSON with the write key as the user name. */
export const post = async (
  address: string,
  body: Fields,
  {
    attempts,
    keepalive,
    options,
    signal,
  }: {
    attempts: number;
    keepalive?: boolean;
    options: RequestOptions;
    signal: AbortSignal;
  }
) => {
  const { headers: own } = options;
  const headers = new Headers({
    "Content-Type": "text/plain",
    ...(isCallable<HeaderBuilder>(own) ? own() : own),
  });
  if (isText(body.writeKey) && body.writeKey) {
    headers.set("Authorization", `Basic ${btoa(`${body.writeKey}:`)}`);
  }
  if (attempts) {
    headers.set("X-Retry-Count", String(attempts));
  }
  const init: RequestInit = {
    body: JSON.stringify(body),
    headers,
    method: "POST",
    signal,
  };
  if (keepalive ?? options.keepalive) {
    init.keepalive = true;
  }
  if (options.credentials) {
    init.credentials = options.credentials;
  }
  if (options.priority) {
    init.priority = options.priority;
  }
  return await fetch(address, init);
};

const textFields = (value: Value) =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).flatMap(([name, item]) => {
      const text = textOf(item);
      return text === undefined ? [] : [[name, text]];
    })
  );

/** Read request options from settings, which can come from the account. */
export const parseRequestOptions = (config: Fields): RequestOptions => {
  const options: RequestOptions = {};
  if (credentials.has(config.credentials)) {
    // SAFETY: The set lists every value of this type.
    options.credentials = config.credentials as RequestCredentials;
  }
  if (priorities.has(config.priority)) {
    // SAFETY: The set lists every value of this type.
    options.priority = config.priority as "auto" | "high" | "low";
  }
  if (config.keepalive === true) {
    options.keepalive = true;
  }
  const own: Value | HeaderBuilder = config.headers;
  options.headers = isCallable<HeaderBuilder>(own) ? own : textFields(own);
  return options;
};
