import type { Config, RequestReply } from "./options.js";
import type { Persistence } from "./persistence.js";
import { stored } from "./property-names.js";
import { numberOf, parseJson, recordOf, textsOf } from "./values.js";

interface Channel {
  config: () => Config;
  persistence: () => Persistence;
  /** Tell PostHog that events were lost. Returns false when that also failed. */
  warn: (message: string) => boolean;
  sessionId: () => string;
}

/** Limit how fast a page can create events, and respect project quotas. */
export class RateLimiter {
  readonly #channel: Channel;
  readonly #blocked = new Map<string, number>();
  #limited = false;
  #dirty = false;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #lastPersist = 0;

  constructor(channel: Channel) {
    this.#channel = channel;
  }
  get #rate() {
    const { rate_limiting: limits } = this.#channel.config();
    const second = limits?.events_per_second || 10;
    return {
      burst: Math.max(limits?.events_burst_limit || second * 10, second),
      second,
    };
  }
  #bucket() {
    const { burst, second } = this.#rate;
    const now = Date.now();
    const saved = recordOf(this.#channel.persistence().get(stored.rateLimit));
    const last = numberOf(saved.last) ?? now;
    const elapsed = Math.max(0, now - last) / 1000;
    return {
      ...saved,
      dropped: numberOf(saved.dropped),
      last: Math.max(last, now),
      tokens: Math.min(
        (numberOf(saved.tokens) ?? burst) + elapsed * second,
        burst
      ),
    };
  }
  get empty() {
    return this.#bucket().tokens < 1;
  }

  /** Use one token. */
  spend() {
    const bucket = this.#bucket();
    const limited = bucket.tokens < 1;
    if (!limited) {
      bucket.tokens = Math.max(0, bucket.tokens - 1);
    }
    if (limited) {
      const dropped = (bucket.dropped ?? 0) + 1;
      const reported =
        !this.#limited && this.#channel.warn(this.#describe(dropped));
      bucket.dropped = reported ? 0 : dropped;
    }
    this.#limited = limited;
    const { dropped, ...rest } = bucket;
    const next = dropped === undefined ? rest : { ...rest, dropped };
    this.#channel.persistence().props[stored.rateLimit] = next;
    this.#schedulePersist(bucket.last);
    return { limited, remaining: bucket.tokens };
  }

  #schedulePersist(now: number) {
    if (now - this.#lastPersist >= 1000) {
      this.#persist(now);
      return;
    }
    this.#dirty = true;
    this.#flushTimer ??= setTimeout(() => {
      this.#flushTimer = undefined;
      if (this.#dirty) {
        this.#persist(Date.now());
      }
    }, 250);
  }

  #persist(now: number) {
    this.#dirty = false;
    this.#lastPersist = now;
    this.#channel.persistence().save();
  }

  flush() {
    if (this.#flushTimer !== undefined) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
    }
    if (this.#dirty) {
      this.#persist(Date.now());
    }
    this.#channel.persistence().flush();
  }

  dispose() {
    if (this.#flushTimer !== undefined) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
    }
    this.#dirty = false;
  }

  #describe(dropped: number) {
    const { property_denylist: denied } = this.#channel.config();
    const { burst, second } = this.#rate;
    const namesPage =
      !denied.includes("$current_url") && !denied.includes("$pathname");
    const session = denied.includes("$session_id")
      ? ""
      : this.#channel.sessionId();
    const details = [
      `${dropped} event(s) dropped since the last warning`,
      namesPage && location.pathname
        ? `triggered on ${location.origin}${location.pathname}`
        : "",
      session ? `session ${session}` : "",
    ].filter(Boolean);
    return `posthog-js client rate limited: ${details.join(", ")}. Config is set to ${second} events per second and ${burst} events burst limit.`;
  }

  /** Remember which kinds of data the project has no quota left for. */
  read({ text }: RequestReply) {
    for (const kind of textsOf(recordOf(parseJson(text)).quota_limited)) {
      this.#blocked.set(kind, Date.now() + 60_000);
    }
  }
  isBlocked(batchKey: string | undefined) {
    return Date.now() < (this.#blocked.get(batchKey || "events") ?? 0);
  }
}
