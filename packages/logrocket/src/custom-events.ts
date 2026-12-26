import { inspect, isString, itemsOf, numericOf } from "./items.js";
import type { Item, Items } from "./items.js";
import { readProperties } from "./properties.js";
import type { Sink } from "./sink.js";

const mostEvents = 20_000;
const mostProperties = 2000;

/** Record the events that the page names itself, within the limits of a session. */
export const createCustomEvents = (
  sink: Sink,
  oncePerSession: (key: string, work: () => void) => void
) => {
  let eventCount = 0;
  let propertyCount = 0;
  let isQuiet = false;
  const warn = (message: string) => sink.log("warn", `LogRocket: ${message}`);
  return {
    reset() {
      eventCount = 0;
      propertyCount = 0;
      isQuiet = false;
    },
    restore(stored: Items) {
      eventCount = numericOf(stored.customEventCount) ?? 0;
      propertyCount = numericOf(stored.customPropCount) ?? 0;
    },
    store: () => ({
      customEventCount: eventCount,
      customPropCount: propertyCount,
    }),
    track(name: Item, properties: Item) {
      if (!isString(name)) {
        warn("the event name is not a string");
        return;
      }
      if (name === "") {
        warn("the event name is empty");
        return;
      }
      if (eventCount >= mostEvents) {
        oncePerSession("WarnOnMaxCustomEvents", () =>
          warn(`max custom events per session (${mostEvents}) exceeded`)
        );
        return;
      }
      eventCount += 1;
      const { accepted, count, ignored, problems } = readProperties(
        itemsOf(inspect(properties)),
        mostProperties - propertyCount
      );
      propertyCount += count;
      if (!isQuiet) {
        for (const problem of problems) {
          warn(problem);
        }
        if (ignored.length > 0) {
          warn(
            `this session has no room for more properties. Left out: ${ignored.join(", ")}`
          );
          isQuiet = true;
        }
      }
      const url = sink.sanitizeUrl(location.href);
      sink.add("CustomEvent", () => ({
        eventName: name,
        eventProperties: accepted,
        url,
      }));
    },
  };
};
export type CustomEvents = ReturnType<typeof createCustomEvents>;
