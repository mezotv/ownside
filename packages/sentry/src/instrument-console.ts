import { inspect, isString, matchesAny } from "./detail.js";
import type { Detail, Pattern } from "./detail.js";
import type { Hub } from "./hub.js";
import { asMethod, patch } from "./patch.js";

export const consoleLevels = [
  "debug",
  "info",
  "warn",
  "error",
  "log",
  "assert",
  "trace",
] as const;
export type ConsoleLevel = (typeof consoleLevels)[number];

/** Report console calls. Calls that match a filter are neither reported nor shown. */
export const watchConsole = (
  hub: Hub,
  handler: (signal: { args: Detail[]; level: ConsoleLevel }) => void,
  early = false
) => {
  hub.topics.once("console", () => {
    for (const level of consoleLevels) {
      patch(hub, console, level, (original) => (...args: Detail[]) => {
        const [first] = args;
        if (isString(first) && matchesAny(first, hub.consoleFilters)) {
          return;
        }
        hub.topics.publish("console", { args, level });
        asMethod(original).apply(inspect(console), args);
      });
    }
  });
  return hub.topics.subscribe("console", handler, early);
};

export const filterConsole = (hub: Hub, filters: Pattern[]) => {
  for (const filter of filters) {
    hub.consoleFilters.add(filter);
  }
};
