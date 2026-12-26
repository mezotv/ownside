import { seconds, spanId, toSeconds } from "./clock.js";
import type { TimeInput } from "./clock.js";
import { inspect, isFinite, isString } from "./detail.js";
import type { Detail } from "./detail.js";
import type {
  Attributes,
  Measurements,
  SpanLinkRecord,
  StaticSpan,
  TraceRecord,
} from "./events.js";
import type { Hub } from "./hub.js";
import { names, nameSource } from "./names.js";
import { QuietSpan } from "./quiet-span.js";
import type {
  Span,
  SpanInit,
  SpanLink,
  SpanStatus,
  StreamedSpan,
} from "./quiet-span.js";

const statusTypes = new Set([
  "deadline_exceeded",
  "unauthenticated",
  "permission_denied",
  "not_found",
  "resource_exhausted",
  "invalid_argument",
  "unimplemented",
  "unavailable",
  "internal_error",
  "unknown_error",
  "cancelled",
  "already_exists",
  "failed_precondition",
  "aborted",
  "out_of_range",
  "data_loss",
]);
const statusText = (status: SpanStatus | undefined) => {
  if (status?.code !== 2) {
    return "ok";
  }
  return status.message && statusTypes.has(status.message)
    ? status.message
    : "internal_error";
};
const simpleStatus = (status: SpanStatus | undefined) =>
  status?.code === 2 && status.message !== "cancelled" ? "error" : "ok";

const linkRecords = (links: SpanLink[] | undefined) =>
  links?.length
    ? links.map(({ attributes, context }): SpanLinkRecord => ({
        attributes,
        sampled: context.traceFlags === 1,
        span_id: context.spanId,
        trace_id: context.traceId,
      }))
    : undefined;

interface SpanEvent {
  name: string;
  time: number;
  attributes: Attributes;
}
const isTime = (
  value: Attributes | TimeInput | undefined
): value is TimeInput =>
  Array.isArray(value) ||
  value instanceof Date ||
  (isFinite(inspect(value)) && Boolean(value));

/** A span that records its timing and attributes, and reports them when it ends. */
export class RecordedSpan extends QuietSpan {
  readonly #hub: Hub;
  readonly #sampled: boolean | undefined;
  readonly #standalone: boolean;
  readonly #parentSpanId: string | undefined;
  readonly #attributes: Attributes = {};
  readonly #events: SpanEvent[] = [];
  #links: SpanLink[] | undefined;
  #name: string | undefined;
  #start: number;
  #end: number | undefined;
  #status: SpanStatus | undefined;

  constructor(hub: Hub, init: SpanInit) {
    super(init);
    this.#hub = hub;
    this.#sampled = init.sampled;
    this.#standalone = init.standalone ?? false;
    this.#parentSpanId = init.parentSpanId;
    this.#name = init.name;
    this.#start = init.startTimestamp || seconds();
    this.#links = init.links;
    this.setAttributes({ [names.origin]: "manual", ...init.attributes });
  }
  override get sampled() {
    return this.#sampled ?? false;
  }
  override get standalone() {
    return this.#standalone;
  }
  override isRecording() {
    return !this.#end && this.sampled;
  }
  override setAttribute<Item>(key: string, value: Item) {
    // Only the first span of a segment says where its name came from.
    if (key === nameSource && value !== undefined && this.root !== this) {
      return this;
    }
    if (value === undefined) {
      Reflect.deleteProperty(this.#attributes, key);
    } else {
      this.#attributes[key] = inspect(value);
    }
    return this;
  }
  override setAttributes(attributes: Attributes) {
    for (const [key, value] of Object.entries(attributes)) {
      this.setAttribute(key, value);
    }
    return this;
  }
  override setStatus(status: SpanStatus) {
    this.#status = status;
    return this;
  }
  override updateName(name: string) {
    this.#name = name;
    return this.setAttribute(nameSource, "custom");
  }
  override updateStartTime(time: TimeInput) {
    this.#start = toSeconds(time);
  }
  override addEvent(
    name: string,
    attributes?: Attributes | TimeInput,
    time?: TimeInput
  ) {
    const early = isTime(attributes);
    this.#events.push({
      attributes: early ? {} : (attributes ?? {}),
      name,
      time: toSeconds(early ? attributes : time),
    });
    return this;
  }
  override addLink(link: SpanLink) {
    return this.addLinks([link]);
  }
  override addLinks(links: SpanLink[]) {
    this.#links = [...(this.#links ?? []), ...links];
    return this;
  }
  override end(time?: TimeInput) {
    if (!this.#end) {
      this.#end = toSeconds(time);
      this.#hub.tracer.finish(this);
    }
  }

  /** Values that setMeasurement stored as span events. */
  measurements(): Measurements | undefined {
    if (this.#events.length === 0) {
      return;
    }
    const result: Measurements = {};
    for (const { attributes, name } of this.#events) {
      const unit = attributes["sentry.measurement_unit"];
      const value = attributes["sentry.measurement_value"];
      if (isString(unit) && isFinite(value)) {
        result[name] = { unit, value };
      }
    }
    return result;
  }
  #text(key: string) {
    const value: Detail = this.#attributes[key];
    return isString(value) ? value : undefined;
  }
  override getStaticSpanJSON(): StaticSpan {
    const exclusive = this.#attributes[names.exclusiveTime];
    return {
      data: this.#attributes,
      description: this.#name,
      exclusive_time: isFinite(exclusive) ? exclusive : undefined,
      links: linkRecords(this.#links),
      measurements: this.measurements(),
      op: this.#text(names.op),
      origin: this.#text(names.origin),
      parent_span_id: this.#parentSpanId,
      profile_id: this.#text(names.profileId),
      span_id: this.spanContext().spanId,
      start_timestamp: this.#start,
      status: statusText(this.#status),
      timestamp: this.#end,
      trace_id: this.spanContext().traceId,
    };
  }
  override getSpanJSON(): StreamedSpan {
    const status = simpleStatus(this.#status);
    const message = this.#status?.message;
    const attributes: Attributes = {};
    if (status === "error" && message) {
      attributes["sentry.status.message"] = message;
    }
    return {
      attributes: { ...attributes, ...this.#attributes },
      end_timestamp: this.#end,
      is_segment: this.root === this,
      links: linkRecords(this.#links),
      name: this.#name ?? "",
      parent_span_id: this.#parentSpanId,
      span_id: this.spanContext().spanId,
      start_timestamp: this.#start,
      status,
      trace_id: this.spanContext().traceId,
    };
  }
}

/** The span and everything below it that was sampled. */
export const spanDescendants = (span: Span) => {
  const found = new Set<Span>();
  const visit = (current: Span) => {
    if (!found.has(current) && current.sampled) {
      found.add(current);
      for (const child of current.children) {
        visit(child);
      }
    }
  };
  visit(span);
  return [...found];
};

/** The ids that connect an event to a span. */
export const traceRecord = (span: Span): TraceRecord => {
  const { isRemote, spanId: id, traceId } = span.spanContext();
  if (isRemote) {
    return {
      parent_span_id: id,
      span_id:
        span.scope?.getPropagationContext().propagationSpanId ?? spanId(),
      trace_id: traceId,
    };
  }
  return {
    parent_span_id: span.getStaticSpanJSON().parent_span_id,
    span_id: id,
    trace_id: traceId,
  };
};

const clientErrors = new Map([
  [401, "unauthenticated"],
  [403, "permission_denied"],
  [404, "not_found"],
  [409, "already_exists"],
  [413, "failed_precondition"],
  [429, "resource_exhausted"],
  [499, "cancelled"],
  [501, "unimplemented"],
  [503, "unavailable"],
  [504, "deadline_exceeded"],
]);
export const statusOfHttp = (code: number): SpanStatus => {
  if (code >= 100 && code < 400) {
    return { code: 1 };
  }
  const general =
    code >= 400 && code < 500 ? "invalid_argument" : "internal_error";
  return { code: 2, message: clientErrors.get(code) ?? general };
};
export const setHttpStatus = (span: Span, code: number) => {
  span.setAttribute(names.status, code);
  span.setStatus(statusOfHttp(code));
};
