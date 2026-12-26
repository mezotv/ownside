import type { MetricOf } from "@ownside/core/vitals";

import type { Client } from "./client.js";
import { componentName, describeElement } from "./elements.js";
import type { Attributes } from "./events.js";
import { interactionKind } from "./interactions.js";
import type { InteractionKind, InteractionMemory } from "./interactions.js";
import { names } from "./names.js";
import { absoluteTime } from "./performance-entries.js";
import type { Span } from "./quiet-span.js";
import { replayOf } from "./telemetry.js";
import type { SpanOptions } from "./tracer.js";

const longestPaint = 60_000;
const longestInteraction = 60_000;
export const isValidPaint = (value: number) =>
  value > 0 && value <= longestPaint;

interface VitalSpan {
  metric: Pick<
    MetricOf<"CLS" | "INP" | "LCP">,
    "name" | "navigationId" | "navigationType" | "value"
  >;
  attributes: Attributes;
  name: string;
  op: string;
  parent: Span | undefined;
  start: number;
  end?: number;
  standalone?: boolean;
}

const replayAttributes = (client: Client): Attributes => {
  const replay = replayOf(client);
  const id = replay?.getReplayId(true);
  return id
    ? {
        [names.replayId]: id,
        "sentry._internal.replay_is_buffering":
          replay?.getRecordingMode() === "buffer" ? true : undefined,
      }
    : {};
};

/** Send one web vital as a span of the page view it belongs to. */
const emitVital = (client: Client, vital: VitalSpan) => {
  const { attributes, end, metric, name, op, parent, standalone, start } =
    vital;
  const { scope, tracer } = client.hub;
  const short = metric.name.toLowerCase();
  const segment = parent
    ? parent.root.getSpanJSON().name
    : scope.getScopeData().transactionName;
  const all: Attributes = {
    [`browser.web_vital.${short}.value`]: metric.value,
    [names.exclusiveTime]: 0,
    [names.op]: op,
    [names.origin]: `auto.http.browser.${short}`,
    "sentry.segment.name": segment,
    "sentry.transaction": segment,
    [names.userAgent]: navigator.userAgent,
    ...attributes,
  };
  if (parent?.getSpanJSON().attributes[names.op] === "pageload") {
    all["sentry.pageload.span_id"] = parent.spanContext().spanId;
  }
  if (metric.navigationType === "soft-navigation") {
    all[names.navigationId] = metric.navigationId;
  }
  all[names.navigationType] = metric.navigationType;
  const options: SpanOptions = {
    attributes: standalone ? { ...all, ...replayAttributes(client) } : all,
    name,
    startTime: start,
  };
  if (parent) {
    options.parentSpan = parent;
  }
  if (standalone) {
    options.experimental = { standalone };
  }
  tracer.startInactive(options).end(end ?? start);
};

const nameOf = (
  client: Client,
  component: string | undefined,
  selector: string | undefined,
  fallback: string,
  staticFallback = fallback
) => (client.streaming ? component || fallback : (selector ?? staticFallback));

export const sendLargestPaint = (
  client: Client,
  metric: MetricOf<"LCP">,
  parent: Span | undefined
) => {
  if (!isValidPaint(metric.value)) {
    return;
  }
  const entry = metric.entries.at(-1);
  const start = absoluteTime(metric.navigationStartTime || 0);
  const selector = entry && describeElement(entry.element);
  const component = componentName(entry?.element);
  const key = "browser.web_vital.lcp";
  emitVital(client, {
    attributes: {
      [`${key}.element`]: selector,
      [`${key}.id`]: entry?.id || undefined,
      [`${key}.load_time`]: entry?.loadTime,
      [`${key}.render_time`]: entry?.renderTime,
      [`${key}.size`]: entry?.size,
      [`${key}.url`]: entry?.url || undefined,
      "ui.component_name": component,
    },
    end: entry ? absoluteTime(entry.startTime) : start + metric.value / 1000,
    metric,
    name: nameOf(client, component, selector, "Largest contentful paint"),
    op: "ui.webvital.lcp",
    parent,
    start,
  });
};

export const sendLayoutShift = (
  client: Client,
  metric: MetricOf<"CLS">,
  parent: Span | undefined
) => {
  const entry = metric.entries.at(-1);
  const sources = entry?.sources ?? [];
  const node = sources[0]?.node;
  const component = componentName(node);
  const attributes: Attributes = { "ui.component_name": component };
  for (const [index, source] of sources.entries()) {
    attributes[`browser.web_vital.cls.source.${index + 1}`] = describeElement(
      source.node
    );
  }
  emitVital(client, {
    attributes,
    metric,
    name: nameOf(
      client,
      component,
      entry && describeElement(node),
      "Layout shift"
    ),
    op: "ui.webvital.cls",
    parent,
    start: absoluteTime(entry?.startTime ?? metric.navigationStartTime ?? 0),
  });
};

const interactionNames: Record<InteractionKind, string> = {
  click: "Click",
  drag: "Drag",
  hover: "Hover",
  press: "Key press",
};
/** Find the interaction behind the value, and what the visitor used. */
const slowestOf = (metric: MetricOf<"INP">, memory?: InteractionMemory) => {
  const entry = metric.entries.find(
    ({ duration, name }) => duration === metric.value && interactionKind(name)
  );
  const cached = memory?.find(entry?.interactionId);
  return {
    cached,
    entry,
    kind: entry && interactionKind(entry.name),
    selector: cached?.element || (entry && describeElement(entry.target)),
  };
};
export const sendInteraction = (
  client: Client,
  metric: MetricOf<"INP">,
  given: Span | undefined,
  memory: InteractionMemory | undefined
) => {
  if (metric.value > longestInteraction) {
    return;
  }
  const { cached, entry, kind, selector } = slowestOf(metric, memory);
  const component = componentName(entry?.target);
  const start = absoluteTime(
    entry?.startTime ?? metric.navigationStartTime ?? 0
  );
  emitVital(client, {
    attributes: {
      "browser.web_vital.inp.interaction_type": kind,
      "browser.web_vital.inp.target":
        selector === "<unknown>" ? undefined : selector,
      [names.exclusiveTime]: entry?.duration ?? metric.value,
      "ui.component_name": component,
    },
    end: start + metric.value / 1000,
    metric,
    name: nameOf(
      client,
      component,
      selector,
      interactionNames[kind ?? "click"],
      "Interaction to next paint"
    ),
    op: `ui.interaction.${kind ?? "click"}`,
    parent: given ?? cached?.span ?? client.hub.scope.span?.root,
    standalone: !client.streaming,
    start,
  });
};
