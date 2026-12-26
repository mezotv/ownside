import { describeValue } from "./describe.js";
import type { DescribeLimits, Loggable } from "./describe.js";
import { wrapMethod } from "./patch.js";
import type { RecorderPlugin } from "./record.js";
import { formatFrame, parseStack } from "./stack.js";

const levels = [
  "assert",
  "clear",
  "count",
  "countReset",
  "debug",
  "dir",
  "dirxml",
  "error",
  "group",
  "groupCollapsed",
  "groupEnd",
  "info",
  "log",
  "table",
  "time",
  "timeEnd",
  "timeLog",
  "trace",
  "warn",
] as const;
export type ConsoleLevel = (typeof levels)[number];
export interface ConsolePluginOptions extends DescribeLimits {
  levels?: readonly ConsoleLevel[];
  /** Messages per recording. A warning replaces the ones after that. Defaults to 1000. */
  limit?: number;
  /** Defaults to "rrweb/console@1", which rrweb viewers recognize. */
  name?: string;
}

const traceOf = (error: Error) => parseStack(error).map(formatFrame);

/** Record console messages, uncaught errors and unhandled rejections. */
export const consolePlugin = ({
  levels: selected = levels,
  limit = 1000,
  name = "rrweb/console@1",
  ...limits
}: ConsolePluginOptions = {}): RecorderPlugin => {
  const describe = (value: Loggable) => describeValue(value, limits);
  return {
    name,
    start(emit, view) {
      const stops: (() => void)[] = [];
      let count = 0;
      let busy = false;
      const report = (level: ConsoleLevel, values: Loggable[]) => {
        if (busy || (level === "assert" && values[0])) {
          return;
        }
        busy = true;
        try {
          count += 1;
          if (count < limit) {
            const payload = level === "assert" ? values.slice(1) : values;
            emit({
              level,
              payload: payload.map(describe),
              // The first calls belong to this recorder.
              trace: traceOf(new Error("trace")).slice(2),
            });
          } else if (count === limit) {
            emit({
              level: "warn",
              payload: [
                describe("The number of log records reached the threshold."),
              ],
              trace: [],
            });
          }
        } catch {
          // A value that cannot be described must not break the page's own call.
        } finally {
          busy = false;
        }
      };
      if (selected.includes("error")) {
        const onError = ({ error, message }: ErrorEvent) => {
          emit({
            level: "error",
            payload: [describe(message)],
            trace: error instanceof Error ? traceOf(error) : [],
          });
        };
        const onRejection = ({ reason }: PromiseRejectionEvent) => {
          const label = "Uncaught (in promise)";
          emit(
            reason instanceof Error
              ? {
                  level: "error",
                  payload: [
                    describe(`${label} ${reason.name}: ${reason.message}`),
                  ],
                  trace: traceOf(reason),
                }
              : {
                  level: "error",
                  payload: [describe(label), describe(reason)],
                  trace: [],
                }
          );
        };
        view.addEventListener("error", onError);
        view.addEventListener("unhandledrejection", onRejection);
        stops.push(() => {
          view.removeEventListener("error", onError);
          view.removeEventListener("unhandledrejection", onRejection);
        });
      }
      for (const level of selected) {
        // SAFETY: Every listed method accepts any values and returns nothing.
        const output = view.console as Record<
          ConsoleLevel,
          (...values: Loggable[]) => void
        >;
        stops.push(
          wrapMethod(output, level, (original) => (...values) => {
            original.apply(view.console, values);
            report(level, values);
          })
        );
      }
      return () => {
        for (const stop of stops) {
          stop();
        }
      };
    },
  };
};
