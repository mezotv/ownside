import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";

import type { Argument, Call, EventEntry, Result } from "./api-types.js";

/** The queue of events, as integrations of Fullstory use it. */
interface EnqueueEvents {
  enqueue: (event: EventEntry) => void;
}
export type Run = (...call: Call) => Result;

export interface FullStoryApi {
  (
    command: string,
    argument?: Argument,
    source?: Value,
    version?: number
  ): Result | Promise<Result>;
  _api?: Run;
  _cookies?: () => Fields;
  _fs_loaded?: boolean;
  _setCookie?: (name: string, value: string) => void;
  _v?: string;
  _withEventQueue?: (
    signature: string,
    task: (queue: EnqueueEvents) => void
  ) => void;
  _withRecorder?: (
    signature: string | undefined,
    task: (recorder: { pageSignature: () => string }) => void
  ) => void;
  disableConsole?: () => void;
  enableConsole?: () => void;
  getCurrentSession?: () => Value;
  getCurrentSessionURL?: (now?: boolean) => Value;
  getFullstoryId?: (node: Node) => number;
  log?: (...values: Value[]) => void;
  q?: Call[];
  restart?: () => void;
  shutdown?: () => void;
}

/** Pages without the snippet get a function with the same behavior. */
export const createStub = (): FullStoryApi => {
  const stub: FullStoryApi = (command, argument, source, version = 2) => {
    const name = command.replace(/Async$/u, "");
    if (name === command) {
      return stub._api?.(name, argument, source, undefined, undefined, version);
    }
    const { promise, reject, resolve } = Promise.withResolvers<Result>();
    stub._api?.(name, argument, source, resolve, reject, version);
    return promise;
  };
  stub._v = "2.1.0";
  return stub;
};

/** Commands of the snippet can end in "Async", and answer at once if they can. */
export const createRun =
  (runCommand: (call: Call) => void): Run =>
  (...[name, argument, source, resolve, reject, version]) => {
    let result: Result;
    runCommand([
      name.replace(/Async$/u, ""),
      argument,
      source,
      resolve && isCallable(resolve)
        ? resolve
        : (value) => {
            result = value;
          },
      reject,
      version,
    ]);
    return result;
  };
