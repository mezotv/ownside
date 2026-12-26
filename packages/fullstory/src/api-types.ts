import type { Fields, Value } from "@ownside/core/values";

import type { RecordedEvent } from "./events.js";

/** What a page can learn about the recording. */
export type Observation = Fields;
export interface ObserveOptions {
  callback?: (observation: Observation) => void;
  type?: string;
}
export type Argument = Value | ObserveOptions;

export interface Disconnect {
  disconnect: () => void;
}
export type Result = Value | Disconnect;

/** A command as the snippet queues it. */
export type Call = [
  name: string,
  argument?: Argument,
  source?: Value,
  resolve?: ((result: Result) => void) | undefined,
  reject?: ((error: Error) => void) | undefined,
  version?: number | undefined,
];

/** An event without its time and place. */
export type EventEntry = Pick<RecordedEvent, "Args" | "Kind" | "resolve">;

export const messages = {
  disabled: "Capture disabled. Turn on debug mode for more information.",
  shutdown: "Shutdown called.",
} as const;
