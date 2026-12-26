import { seconds, toSeconds } from "./clock.js";
import type { TimeInput } from "./clock.js";
import type { Hub } from "./hub.js";
import { names } from "./names.js";
import type { Span } from "./quiet-span.js";
import { isIgnoredSpan } from "./sampling.js";
import { RecordedSpan, spanDescendants } from "./span.js";
import type { SpanOptions } from "./tracer.js";

export interface IdleOptions {
  /** Finish this long after the last child ended, in milliseconds. */
  idleTimeout?: number | undefined;
  finalTimeout?: number | undefined;
  /** Finish when one child runs longer than this. */
  childSpanTimeout?: number | undefined;
  /** Wait for the idleSpanEnableAutoFinish hook before finishing. */
  disableAutoFinish?: boolean | undefined;
  trimIdleSpanEndTimestamp?: boolean | undefined;
}

type Timer = ReturnType<typeof setTimeout> | undefined;

/** Finish a span once nothing below it has happened for a while. */
class IdleSpan {
  readonly #hub: Hub;
  readonly #span: Span;
  readonly #options: Required<{
    [Key in keyof IdleOptions]: NonNullable<IdleOptions[Key]>;
  }>;
  readonly #children = new Set<string>();
  readonly #cleanups: (() => void)[] = [];
  readonly #finish: (time?: TimeInput) => void;
  #reason = "externalFinish";
  #automatic: boolean;
  #finished = false;
  #idle: Timer;
  #child: Timer;

  constructor(hub: Hub, span: Span, options: IdleOptions) {
    this.#hub = hub;
    this.#span = span;
    this.#options = {
      childSpanTimeout: options.childSpanTimeout ?? 15_000,
      disableAutoFinish: options.disableAutoFinish ?? false,
      finalTimeout: options.finalTimeout ?? 30_000,
      idleTimeout: options.idleTimeout ?? 1000,
      trimIdleSpanEndTimestamp: options.trimIdleSpanEndTimestamp ?? true,
    };
    this.#automatic = !this.#options.disableAutoFinish;
    this.#finish = span.end.bind(span);
    span.end = (time) => this.#end(time);
    this.#watch();
    if (this.#automatic) {
      this.#waitForIdle();
    }
    const final = setTimeout(() => {
      if (!this.#finished) {
        span.setStatus({ code: 2, message: "deadline_exceeded" });
        this.#reason = "finalTimeout";
        span.end();
      }
    }, this.#options.finalTimeout);
    this.#cleanups.push(() => clearTimeout(final));
    hub.onDispose(() => this.#stop());
  }
  #watch() {
    const { client } = this.#hub;
    if (!client) {
      return;
    }
    const span = this.#span;
    this.#cleanups.push(
      client.on("spanStart", (started) => {
        const running =
          started !== span &&
          !started.standalone &&
          !started.getSpanJSON().end_timestamp;
        if (running && spanDescendants(span).includes(started)) {
          this.#children.add(started.spanContext().spanId);
          clearTimeout(this.#idle);
          this.#waitForChildren();
        }
      }),
      client.on("spanEnd", (ended) => {
        this.#children.delete(ended.spanContext().spanId);
        if (this.#children.size === 0 && ended !== span) {
          clearTimeout(this.#child);
          this.#waitForIdle(seconds() + this.#options.idleTimeout / 1000);
        }
      }),
      client.on("idleSpanEnableAutoFinish", (allowed) => {
        if (allowed === span) {
          this.#automatic = true;
          this.#waitForIdle();
          if (this.#children.size > 0) {
            this.#waitForChildren();
          }
        }
      })
    );
  }
  #waitForIdle(endTime?: number) {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => {
      if (!this.#finished && this.#children.size === 0 && this.#automatic) {
        this.#reason = "idleTimeout";
        this.#span.end(endTime);
      }
    }, this.#options.idleTimeout);
  }
  #waitForChildren() {
    const { childSpanTimeout } = this.#options;
    const endTime = seconds() + childSpanTimeout / 1000;
    clearTimeout(this.#child);
    this.#child = setTimeout(() => {
      if (!this.#finished && this.#automatic) {
        this.#reason = "heartbeatFailed";
        this.#span.end(endTime);
      }
    }, childSpanTimeout);
  }

  #end(time: TimeInput | undefined) {
    const span = this.#span;
    const { client } = this.#hub;
    if (this.#finished) {
      return;
    }
    client?.emit("beforeIdleSpanEnd", span);
    if (!(span instanceof RecordedSpan)) {
      this.#stop();
      return;
    }
    const end = this.#trim(time ? toSeconds(time) : seconds());
    this.#stop();
    this.#settle(end);
    this.#finish(end);
  }
  /** End with the last child instead of after the idle time. */
  #trim(end: number) {
    const span = this.#span;
    const children = spanDescendants(span).filter((child) => child !== span);
    if (children.length === 0 || !this.#options.trimIdleSpanEndTimestamp) {
      return end;
    }
    const rules = this.#hub.client?.getOptions().ignoreSpans;
    const ends = children
      .map((child) => child.getStaticSpanJSON())
      .filter(
        ({ data, description, op }) =>
          !isIgnoredSpan({ attributes: data, description, op }, rules)
      )
      .map(({ timestamp }) => timestamp ?? 0)
      .filter(Boolean);
    const start = span.getStaticSpanJSON().start_timestamp;
    const last = ends.length > 0 ? Math.max(...ends) : Infinity;
    return Math.min(
      start + this.#options.finalTimeout / 1000,
      Math.max(start, Math.min(end, last))
    );
  }
  #settle(end: number) {
    const span = this.#span;
    if (!span.getStaticSpanJSON().data[names.finishReason]) {
      span.setAttribute(names.finishReason, this.#reason);
    }
    const { finalTimeout, idleTimeout } = this.#options;
    const longest = (finalTimeout + idleTimeout) / 1000;
    let discarded = 0;
    for (const child of spanDescendants(span)) {
      if (child !== span) {
        if (child.isRecording()) {
          child.setStatus({ code: 2, message: "cancelled" });
          child.end(end);
        }
        const { start_timestamp: start, timestamp = 0 } =
          child.getStaticSpanJSON();
        if (start > end || timestamp - start > longest) {
          span.children.delete(child);
          discarded += 1;
        }
      }
    }
    if (discarded > 0) {
      span.setAttribute("sentry.idle_span_discarded_spans", discarded);
    }
  }
  #stop() {
    this.#finished = true;
    this.#children.clear();
    clearTimeout(this.#idle);
    clearTimeout(this.#child);
    for (const cleanup of this.#cleanups.splice(0)) {
      cleanup();
    }
  }
  onStop(cleanup: () => void) {
    this.#cleanups.push(cleanup);
  }
}

/** Start an active span that ends by itself. */
export const startIdleSpan = (
  hub: Hub,
  options: SpanOptions,
  idle: IdleOptions
) => {
  const { client, scope, tracer } = hub;
  client?.ensureStreaming();
  if (!client || !tracer.enabled) {
    return tracer.quiet(scope);
  }
  const previous = scope.span;
  const span = tracer.startInactive(options);
  scope.span = span;
  new IdleSpan(hub, span, idle).onStop(() => {
    scope.span = previous;
  });
  return span;
};
