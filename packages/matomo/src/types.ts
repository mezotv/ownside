import type { Fields, Value } from "@ownside/core/values";

import type { Tracker } from "./tracker.js";

/** Text or a number. Pages pass both to most Matomo methods. */
export type Label = string | number;
export type Scalar = Label | boolean | null | undefined;
/** A page title, or an element that holds one. */
export type Title = string | { text: string } | null | undefined;
export type CustomData = Fields | null;
export type { Value } from "@ownside/core/values";

export interface SendResult {
  isSendBeacon?: boolean;
  request: string | string[];
  success: boolean;
  trackerUrl: string;
  xhr?: XMLHttpRequest;
}
export type Done = ((result: SendResult) => void) | null;

export interface PluginContext {
  request?: string;
  tracker?: Tracker;
}
export type RegisterHook = <Hook extends object>(
  name: string,
  hook: Hook
) => Hook | null;
/** A Matomo tracker plugin. Each method may return parameters to append. */
export type Plugin = Partial<
  Record<
    string,
    | ((context: PluginContext, register?: RegisterHook) => string | undefined)
    | ((context: PluginContext, register?: RegisterHook) => void)
  >
>;

/** An argument in a queued call. */
export type Argument =
  | Value
  | Element
  | Document
  | ((...values: never[]) => void);
export type Task = (this: Tracker, ...values: Argument[]) => void;
export type Call = [method: string | Task, ...values: Argument[]];
