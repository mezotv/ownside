import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";

import type { HubListener } from "./hub.js";
import type { PageContext } from "./site.js";

export interface EventCommand {
  name: string;
  properties?: Fields | undefined;
}
export interface FindifyCommand {
  name: string;
  props?: Value;
}
export interface Subscription {
  callback?: HubListener;
  /** The topic, such as `dy-event` or `spa-ready`. */
  on: string;
}
export interface PageChange {
  context?: PageContext;
  /** Set to false to keep the change out of page view counts. */
  countAsPageview?: boolean;
  /** Start campaigns before the server knows the new page. */
  executeBeforeConditionsAreReady?: boolean;
  url?: string;
}
export interface TagCommand {
  callback?: () => void;
  inline?: boolean;
  name: number | string;
  selector?: string;
}
export interface TrackEvent {
  action: Value;
  category: Value;
  label?: Value;
  properties?: { label?: Value; value?: Value };
  value?: Value;
}
export interface ErrorCommand {
  error?: Error;
  name: string;
  /** One in this many errors is reported. */
  sampleRate?: number;
}

/** The commands of `DY.API(name, value)` and what each one takes. */
export interface Commands {
  "call-cookie-mirror": undefined;
  callback: () => void;
  context: PageContext;
  event: EventCommand;
  experiment: EventCommand;
  identify: { type?: string; uid: string };
  internal_error: ErrorCommand;
  internal_error_with_sample_rate: ErrorCommand;
  performance_report: Value;
  pub: { args?: Value[]; on: string };
  report: Fields;
  /** Pass an event or a page view on to Findify. */
  reportFindify: FindifyCommand;
  report_metric: Fields;
  "report-error": ErrorCommand;
  smartTag: TagCommand;
  spa: PageChange | undefined;
  spa_end: PageChange | undefined;
  spa_start: PageChange | undefined;
  stats_report: Value;
  sub: Subscription;
  sub_once: Subscription;
  track_event: TrackEvent;
  track_pageview: { url?: string } | undefined;
  unsub: Subscription;
  with_consent: () => void;
}
export type Send = <Name extends keyof Commands>(
  name: Name,
  ...value: undefined extends Commands[Name]
    ? [value?: Commands[Name]]
    : [value: Commands[Name]]
) => void;
export type Handlers = {
  [Name in keyof Commands]: (value: NonNullable<Commands[Name]>) => void;
};
/** The arguments of one call to `DY.API`. */
export type QueuedCommand = ArrayLike<Commands[keyof Commands] | string>;

const takesFunction = new Set<keyof Commands>(["callback", "with_consent"]);
/** These also run without a value. */
const takesNothing = new Set<keyof Commands>([
  "call-cookie-mirror",
  "performance_report",
  "spa",
  "spa_end",
  "spa_start",
  "stats_report",
  "track_pageview",
]);

/** Run one command. Unknown names and unsuitable values are ignored. */
export const runCommand = (handlers: Handlers, command: QueuedCommand) => {
  const { 0: first, 1: value } = command;
  const name = String(first);
  if (!Object.hasOwn(handlers, name)) {
    return;
  }
  // SAFETY: The handlers name every command.
  const known = name as keyof Commands;
  const fits = takesFunction.has(known)
    ? isCallable(value)
    : takesNothing.has(known) || value instanceof Object;
  if (fits) {
    // SAFETY: Each handler belongs to the value of its own command.
    const handler = handlers[known] as (given: typeof value | Fields) => void;
    handler(value ?? {});
  }
};
