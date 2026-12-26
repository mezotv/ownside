import { randomId } from "@ownside/core/crypto";

import { cancelEvent } from "./cancelation.js";
import type { Failure } from "./cancelation.js";
import { fieldsOf, writePath } from "./values.js";
import type { Fields, Value } from "./values.js";

export type EventType =
  | "alias"
  | "group"
  | "identify"
  | "page"
  | "screen"
  | "track";
export interface Integrations extends Fields {
  All?: boolean | undefined;
  [name: string]: boolean | Fields | undefined;
}
export interface AnalyticsEvent extends Fields {
  anonymousId?: string | null | undefined;
  category?: string | undefined;
  context: Fields;
  event?: string | undefined;
  groupId?: string | null | undefined;
  integrations: Integrations;
  messageId: string;
  name?: string | undefined;
  previousId?: string | null | undefined;
  properties?: Fields | undefined;
  timestamp?: Date | string | undefined;
  traits?: Fields | undefined;
  type: EventType;
  userId?: string | null | undefined;
}

export type LogLevel = "debug" | "error" | "info" | "warn";
export interface LogEntry {
  extras?: LogDetail | undefined;
  level: LogLevel;
  message: string;
  time: Date;
}
export type LogDetail = Fields | Error;
export interface Metric {
  metric: string;
  tags: string[];
  timestamp: number;
  type: "counter" | "gauge";
  value: number;
}
/** Receives counters that a vendor reports to its own metrics endpoint. */
export type Meter = (metric: string, tags: string[]) => void;

/** One event on its way through the plugins, with its log and counters. */
export class EventContext {
  attempts = 0;
  event: AnalyticsEvent;
  readonly id: string;
  readonly logger: { flush: () => void; logs: LogEntry[] };
  readonly stats: {
    flush: () => void;
    gauge: (metric: string, value: number, tags?: string[]) => void;
    increment: (metric: string, by?: number, tags?: string[]) => void;
    metrics: Metric[];
  };
  #failure: { reason: Failure } | undefined;
  readonly #meter: Meter | undefined;

  constructor(event: AnalyticsEvent, id = randomId(), meter?: Meter) {
    this.event = event;
    this.id = id;
    this.#meter = meter;
    const logs: LogEntry[] = [];
    this.logger = {
      flush() {
        for (const { extras, level, message } of logs.splice(0)) {
          console[level](message, extras ?? "");
        }
      },
      logs,
    };
    const metrics: Metric[] = [];
    const record = (
      type: Metric["type"],
      metric: string,
      value: number,
      tags: string[]
    ) => metrics.push({ metric, tags, timestamp: Date.now(), type, value });
    this.stats = {
      flush() {
        if (metrics.length) {
          console.table(metrics.splice(0));
        }
      },
      gauge: (metric, value, tags = []) => {
        record("gauge", metric, value, tags);
      },
      increment: (metric, by = 1, tags = []) => {
        record("counter", metric, by, tags);
        this.#meter?.(metric, tags);
      },
      metrics,
    };
  }

  readonly isSame = (other: EventContext) => other.id === this.id;
  readonly cancel = cancelEvent;
  readonly log = (level: LogLevel, message: string, extras?: LogDetail) => {
    this.logger.logs.push({ extras, level, message, time: new Date() });
  };
  /** Set a dotted path. An integration that is off stays off. */
  readonly updateEvent = (path: string, value: Value) => {
    const [root, name = ""] = path.split(".");
    const blocked =
      root === "integrations" && this.event.integrations[name] === false;
    if (!blocked) {
      writePath(this.event, path, value);
    }
    return this.event;
  };
  readonly failedDelivery = () => this.#failure;
  readonly setFailedDelivery = (failure: { reason: Failure }) => {
    this.#failure = failure;
  };
  readonly logs = () => this.logger.logs;
  readonly flush = () => {
    this.logger.flush();
    this.stats.flush();
  };
  /** Continue with another version of the event and the same counters. */
  readonly fork = (event: AnalyticsEvent) =>
    new EventContext(event, undefined, this.#meter);
  readonly toJSON = () => ({
    event: this.event,
    id: this.id,
    logs: this.logger.logs,
    metrics: this.stats.metrics,
  });
}

const types = new Set<Value>([
  "alias",
  "group",
  "identify",
  "page",
  "screen",
  "track",
]);
/** Accept a stored record as an event only when it has the required fields. */
export const parseEvent = (value: Value): AnalyticsEvent | undefined => {
  const fields = fieldsOf(value);
  if (!types.has(fields.type)) {
    return undefined;
  }
  const { context, integrations, messageId } = fields;
  // SAFETY: The type is known and the remaining required fields get defaults.
  return {
    ...fields,
    context: fieldsOf(context),
    integrations: fieldsOf(integrations),
    messageId: String(messageId),
  } as AnalyticsEvent;
};
