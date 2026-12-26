import type { RecordedEvent, StackEntry } from "./encoder.js";
import type { Items } from "./items.js";
import type { MessageName } from "./schema.js";

export interface AddOptions {
  /** Page address at the time of the event. */
  href?: string | undefined;
  /** Memory that the data takes, when it is already known. */
  size?: number | undefined;
  stack?: StackEntry[] | undefined;
  threadID?: number | undefined;
  time?: number | undefined;
}
export interface EventContext {
  /** Number that the event will get when nothing drops it. */
  seqID: number;
  time: number;
}
/** Describe an event when it is recorded. Null drops it. */
export type Build = (context: EventContext) => Items | null | undefined;

/** The part of the recorder that capture modules write to. */
export interface Sink {
  add: (type: MessageName, build: Build, options?: AddOptions) => void;
  log: (level: "error" | "warn", message: string) => void;
  sanitizeUrl: (url: string | undefined) => string;
}
/** Follows recorded events to derive new ones from them. */
export interface EventObserver {
  isReady: () => boolean;
  observe: (event: RecordedEvent) => void;
}
