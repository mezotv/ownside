import { parseFields, isNumber, isText, fieldsOf } from "@ownside/core/values";

import type { Client } from "./client.js";
import { wallSeconds } from "./clock.js";
import type { Propagation } from "./events.js";
import { names } from "./names.js";
import type { Span, SpanContext } from "./quiet-span.js";

interface PreviousTrace {
  spanContext: SpanContext;
  startTimestamp: number;
  sampleRate: number;
  sampleRand: number;
}
export type LinkMode = "in-memory" | "session-storage" | "off";
const storageKey = "sentry_previous_trace";
const longestGap = 3600;

const load = (): PreviousTrace | undefined => {
  try {
    const stored = parseFields(sessionStorage.getItem(storageKey));
    const { sampleRand, sampleRate, spanContext, startTimestamp } =
      stored ?? {};
    const { spanId, traceFlags, traceId } = fieldsOf(spanContext);
    if (
      isText(spanId) &&
      isText(traceId) &&
      isNumber(startTimestamp) &&
      isNumber(sampleRate) &&
      isNumber(sampleRand)
    ) {
      return {
        sampleRand,
        sampleRate,
        spanContext: { spanId, traceFlags: Number(traceFlags), traceId },
        startTimestamp,
      };
    }
  } catch {
    // Storage can be blocked. The traces then stay unlinked.
  }
};
const store = (trace: PreviousTrace | undefined) => {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(trace));
  } catch {
    // Storage can be blocked or full.
  }
};

const nextTrace = (
  previous: PreviousTrace | undefined,
  span: Span,
  propagation: Propagation
): PreviousTrace => {
  const { attributes, start_timestamp } = span.getSpanJSON();
  const rate = Number(
    attributes[names.sampleRate] ?? propagation.dsc?.sample_rate
  );
  const current: PreviousTrace = {
    sampleRand: propagation.sampleRand,
    sampleRate: Number.isNaN(rate) ? 0 : rate,
    spanContext: span.spanContext(),
    startTimestamp: start_timestamp,
  };
  if (!previous) {
    return current;
  }
  const { spanId, traceFlags, traceId } = previous.spanContext;
  if (traceId === current.spanContext.traceId) {
    return previous;
  }
  if (wallSeconds() - previous.startTimestamp <= longestGap) {
    span.addLink({
      attributes: { [names.linkType]: "previous_trace" },
      context: previous.spanContext,
    });
    span.setAttribute(
      "sentry.previous_trace",
      `${traceId}-${spanId}-${traceFlags === 1 ? 1 : 0}`
    );
  }
  return current;
};

/** Withdrawn consent also ends the link between visits. */
export const deletePreviousTrace = () => {
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    // The browser blocks storage for this page.
  }
};

/** Link each new trace to the one before it, so that a visit can be followed. */
export const linkTraces = (
  client: Client,
  mode: LinkMode,
  consistentSampling: boolean
) => {
  const { hub } = client;
  const stores = mode === "session-storage";
  let previous = stores ? load() : undefined;
  client.on("spanStart", (span) => {
    if (span.root === span && client.enabled) {
      previous = nextTrace(previous, span, hub.scope.getPropagationContext());
      if (stores) {
        store(previous);
      }
    }
  });
  if (!consistentSampling) {
    return;
  }
  let isFirst = true;
  client.on("beforeSampling", (draft) => {
    const { scope } = hub;
    const propagation = scope.getPropagationContext();
    if (!previous) {
      return;
    }
    if (isFirst && propagation.parentSpanId) {
      // The server already decided for this page load.
      isFirst = false;
      return;
    }
    const sampled = previous.spanContext.traceFlags === 1;
    scope.setPropagationContext({
      ...propagation,
      dsc: {
        ...propagation.dsc,
        sample_rate: String(previous.sampleRate),
        sampled: String(sampled),
      },
      sampleRand: previous.sampleRand,
    });
    draft.parentSampled = sampled;
    draft.parentSampleRate = previous.sampleRate;
    draft.spanAttributes = {
      ...draft.spanAttributes,
      [names.previousSampleRate]: previous.sampleRate,
    };
  });
};
