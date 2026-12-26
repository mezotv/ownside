import { wrapMethod } from "@ownside/replay/patch";

import { addMessage } from "./failures.js";
import { guarded, inspect } from "./items.js";
import type { Item } from "./items.js";
import type { ConsoleLevel, ConsoleOptions } from "./options.js";
import type { Sink } from "./sink.js";

const levels = ["log", "warn", "info", "error", "debug"] as const;

const isRecorded = (
  level: ConsoleLevel,
  isEnabled: ConsoleOptions["isEnabled"]
) =>
  isEnabled === undefined ||
  (isEnabled !== false && (isEnabled === true || isEnabled[level] !== false));
const describe = (args: Item[]): Item =>
  args.length >= 2 && args[0] === "ERROR"
    ? `ERROR ${guarded(() => String(args[1])) ?? ""}`.trimEnd()
    : args[0];

/** Record what the page writes to the console. */
export const observeConsole = (
  add: Sink["add"],
  options: ConsoleOptions,
  isOwn: () => boolean,
  signal: AbortSignal
) => {
  for (const level of levels) {
    const restore = wrapMethod(
      console,
      level,
      (original) =>
        function write(this: Console, ...values) {
          original.apply(this, values);
          if (
            signal.aborted ||
            isOwn() ||
            !isRecorded(level, options.isEnabled)
          ) {
            return;
          }
          const args = values.map(inspect);
          add("core.LogEvent", () => {
            if (level === "error" && options.shouldAggregateConsoleErrors) {
              addMessage(add, describe(args), args, { isConsole: true });
            }
            return { args, logLevel: level.toUpperCase() };
          });
        }
    );
    signal.addEventListener("abort", restore, { once: true });
  }
};
