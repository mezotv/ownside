import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields } from "@ownside/core/values";

import type { Listener } from "./hub.js";
import type { IdentityTokenProvider } from "./settings.js";

export type SegmentReader = () => Value;
/** Options with callbacks, or a user of Segment that is read through methods. */
export interface CommandObject {
  [name: string]:
    | Value
    | IdentityTokenProvider
    | Listener
    | SegmentReader
    | CommandObject;
}
export type PxArgument =
  | Value
  | CommandObject
  | IdentityTokenProvider
  | Listener;

const isData = (value: PxArgument): value is Value => !isCallable(value);
/** The data in an argument. Functions count as absent. */
export const dataOf = (value: PxArgument): Value =>
  isData(value) ? value : undefined;
export const recordOf = (value: PxArgument): Fields => fieldsOf(dataOf(value));
export const isRecord = (value: PxArgument): value is Fields =>
  isFields(dataOf(value));
/** The callback in an options object. */
export const callbackOf = (
  options: PxArgument,
  name: string
): Listener | undefined => {
  if (!isRecord(options)) {
    return;
  }
  const source: CommandObject = options;
  const value = source[name];
  // SAFETY: Callbacks of the page receive data and return nothing that is read.
  return isCallable(value) ? (value as Listener) : undefined;
};
