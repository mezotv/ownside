import type { Host } from "./host.js";
import type { IdentityClaim, RequestReply } from "./options.js";
import { withQuery } from "./queries.js";
import { isRecord, isText, textOf } from "./values.js";
import type { Properties } from "./values.js";

const root = "/api/conversations/v1/widget";

export interface TicketQuery {
  limit?: number;
  offset?: number;
  status?: string;
}
const failureOf = ({ json, statusCode }: RequestReply, fallback: string) => {
  if (statusCode === 0) {
    return "Unable to reach the server. Please check your connection and try again.";
  }
  if (statusCode === 429) {
    return "Too many requests. Please wait before trying again.";
  }
  const { detail, error, message } = isRecord(json) ? json : {};
  return textOf(error) || textOf(detail) || textOf(message) || fallback;
};

const reservedClaim = /^(?:distinct_id|hash|(?:hash|exp)_.*)?$/u;
const claimProperties = ([name, claim]: [string, IdentityClaim]): [
  string,
  string,
][] => {
  if (reservedClaim.test(name)) {
    return [];
  }
  const { expires_at: expires, hash, value } = claim ?? {};
  if (!isText(value) || !value || !isText(hash) || !hash) {
    return [];
  }
  const proof: [string, string][] = [
    [`identity_${name}`, value],
    [`identity_hash_${name}`, hash],
  ];
  return Number.isInteger(expires) && Number(expires) > 0
    ? [...proof, [`identity_exp_${name}`, String(expires)]]
    : proof;
};

interface Call {
  path: string;
  method: "GET" | "POST";
  data?: Properties;
  query?: Record<string, string>;
  failure: string;
  /** See the status of a request that repeats. */
  settled?: ((statusCode: number) => void) | undefined;
}

/** Requests to PostHog's support inbox. */
export class ConversationApi {
  readonly #host: Host;
  readonly #token: string;
  readonly #waiting = new Set<(reason: Error) => void>();
  readonly sessionId: () => string;
  onPolled: ((statusCode: number) => void) | undefined;

  constructor(host: Host, token: string, sessionId: () => string) {
    this.#host = host;
    this.#token = token;
    this.sessionId = sessionId;
  }

  /** Proof from the page's own server of who the visitor is. */
  get identity(): Record<string, string> | undefined {
    const {
      identity_claims: claims,
      identity_distinct_id: id,
      identity_hash: hash,
    } = this.#host.config;
    return id && hash
      ? {
          identity_distinct_id: id,
          identity_hash: hash,
          ...Object.fromEntries(
            Object.entries(claims ?? {}).flatMap(claimProperties)
          ),
        }
      : undefined;
  }
  get owner() {
    return this.identity ?? { widget_session_id: this.sessionId() };
  }

  #call({ data, failure, method, path, query = {}, settled }: Call) {
    const { promise, reject, resolve } = Promise.withResolvers<Properties>();
    this.#waiting.add(reject);
    this.#host.send({
      callback: (reply) => {
        this.#waiting.delete(reject);
        settled?.(reply.statusCode);
        if (reply.statusCode !== 200 && reply.statusCode !== 201) {
          reject(new Error(failureOf(reply, failure)));
        } else if (isRecord(reply.json)) {
          resolve(reply.json);
        } else {
          reject(new Error("Invalid response from server"));
        }
      },
      callbackOnDrop: true,
      headers: { "X-Conversations-Token": this.#token },
      method,
      url: withQuery(this.#host.router.url("api", `${root}/${path}`), query),
      ...(data && { data }),
      ...(method === "GET" && { stamp: "query" as const }),
    });
    return promise;
  }

  send(message: Properties) {
    return this.#call({
      data: message,
      failure: "Failed to send message",
      method: "POST",
      path: "message",
    });
  }
  messages(ticket: string, after?: string) {
    return this.#call({
      failure: "Failed to fetch messages",
      method: "GET",
      path: `messages/${ticket}`,
      query: { limit: "50", ...this.owner, ...(after && { after }) },
      settled: this.onPolled,
    });
  }
  markRead(ticket: string) {
    return this.#call({
      data: this.owner,
      failure: "Failed to mark messages as read",
      method: "POST",
      path: `messages/${ticket}/read`,
    });
  }
  tickets({ limit = 20, offset = 0, status }: TicketQuery = {}) {
    return this.#call({
      failure: "Failed to fetch tickets",
      method: "GET",
      path: "tickets",
      query: {
        limit: String(limit),
        offset: String(offset),
        ...this.owner,
        ...(status && { status }),
      },
      settled: this.onPolled,
    });
  }
  restore(token: string, page: string) {
    return this.#call({
      data: {
        current_url: page,
        distinct_id: this.#host.distinctId,
        restore_token: token,
        widget_session_id: this.sessionId(),
      },
      failure: "Failed to restore conversations",
      method: "POST",
      path: "restore",
    });
  }
  requestRestore(email: string, page: string) {
    return this.#call({
      data: { email, request_url: page },
      failure: "Failed to request restore link",
      method: "POST",
      path: "restore/request",
    });
  }
  /** Settle calls whose reply will never be used. */
  cancel() {
    for (const reject of this.#waiting) {
      reject(new Error("Conversations were closed"));
    }
    this.#waiting.clear();
  }
}
