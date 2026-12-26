import { hexId, spanId } from "./clock.js";
import type { TimeInput } from "./clock.js";
import type {
  Attributes,
  SamplingContext,
  SpanLinkRecord,
  StaticSpan,
} from "./events.js";
import type { Scope } from "./scope.js";

export interface SpanContext {
  spanId: string;
  traceId: string;
  traceFlags: number;
  isRemote?: boolean;
}
export interface SpanLink {
  context: SpanContext;
  attributes?: Attributes;
}
/** 0 is unset, 1 is ok and 2 is an error. */
export interface SpanStatus {
  code: 0 | 1 | 2;
  message?: string | undefined;
}
/** A span in the format of the streamed lifecycle. */
export interface StreamedSpan {
  name: string;
  span_id: string;
  trace_id: string;
  parent_span_id?: string | undefined;
  start_timestamp: number;
  end_timestamp?: number | undefined;
  is_segment: boolean;
  status: "ok" | "error";
  attributes: Attributes;
  links?: SpanLinkRecord[] | undefined;
}
export type DropReason =
  | "callback_error"
  | "ignored"
  | "no_parent_span"
  | "sample_rate";

export interface SpanInit {
  name?: string | undefined;
  traceId?: string | undefined;
  spanId?: string | undefined;
  parentSpanId?: string | undefined;
  sampled?: boolean | undefined;
  startTimestamp?: number | undefined;
  attributes?: Attributes | undefined;
  links?: SpanLink[] | undefined;
  standalone?: boolean | undefined;
}

/**
 * A span that records nothing. It keeps its place in the trace, so that headers
 * and errors still carry the right ids.
 */
export class QuietSpan {
  readonly #traceId: string;
  readonly #spanId: string;
  /** Overridden where a span records something. */
  readonly #records = false;
  dropReason: DropReason | undefined;
  /** Bookkeeping that the hub shares between spans of one trace. */
  readonly children = new Set<QuietSpan>();
  root: QuietSpan = this;
  scope: Scope | undefined;
  isolationScope: Scope | undefined;
  frozenContext: SamplingContext | undefined;

  constructor(init: SpanInit = {}, dropReason?: DropReason) {
    this.#traceId = init.traceId || hexId();
    this.#spanId = init.spanId || spanId();
    this.dropReason = dropReason;
  }
  get sampled(): boolean {
    return this.#records;
  }
  get standalone(): boolean {
    return this.#records;
  }
  spanContext(): SpanContext {
    return {
      spanId: this.#spanId,
      traceFlags: Number(this.sampled),
      traceId: this.#traceId,
    };
  }
  isRecording() {
    return this.sampled;
  }
  // oxlint-disable-next-line class-methods-use-this -- a recorded span overrides it
  end(_time?: TimeInput) {
    // Nothing was recorded.
  }
  setAttribute<Item>(_key: string, _value: Item) {
    return this;
  }
  setAttributes(_attributes: Attributes) {
    return this;
  }
  setStatus(_status: SpanStatus) {
    return this;
  }
  updateName(_name: string) {
    return this;
  }
  // oxlint-disable-next-line class-methods-use-this -- a recorded span overrides it
  updateStartTime(_time: TimeInput) {
    // Nothing was recorded.
  }
  addEvent(
    _name: string,
    _attributes?: Attributes | TimeInput,
    _time?: TimeInput
  ) {
    return this;
  }
  addLink(_link: SpanLink) {
    return this;
  }
  addLinks(_links: SpanLink[]) {
    return this;
  }
  // oxlint-disable-next-line class-methods-use-this -- part of the public span interface
  recordException<Thrown>(_exception: Thrown, _time?: TimeInput) {
    // Sentry spans leave exceptions to captureException.
  }
  getStaticSpanJSON(): StaticSpan {
    return {
      data: {},
      span_id: this.#spanId,
      start_timestamp: 0,
      status: "ok",
      trace_id: this.#traceId,
    };
  }
  getSpanJSON(): StreamedSpan {
    return {
      attributes: {},
      is_segment: this.root === this,
      name: "",
      span_id: this.#spanId,
      start_timestamp: 0,
      status: "ok",
      trace_id: this.#traceId,
    };
  }
}
export type Span = QuietSpan;
