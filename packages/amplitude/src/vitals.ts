import { observeVitals } from "@ownside/core/vitals";
import type { VitalsClient } from "@ownside/core/vitals";

import type { EventPlugin } from "./plugin.js";
import { labeled, named, pageProperties } from "./properties.js";

/** Reports the loading and responsiveness of the page once, when it is first hidden. */
export const vitalsPlugin = (measure = observeVitals): EventPlugin => {
  let controller = new AbortController();
  let vitals: VitalsClient | undefined;
  return {
    name: "web-vitals-browser",
    setup({ loggerProvider }, client) {
      controller = new AbortController();
      const report = {
        ...pageProperties(loggerProvider),
        ...labeled({ "Page Title": document.title }),
      };
      vitals = measure(
        ({ delta, entries, id, name, navigationType, rating, value }) => {
          const navigationStart = Math.floor(performance.timeOrigin);
          const start = entries[0]?.startTime ?? 0;
          Object.assign(
            report,
            labeled({
              [name]: {
                delta,
                id,
                navigationStart,
                navigationType,
                rating,
                timestamp: Math.floor(performance.timeOrigin + start),
                value,
              },
            })
          );
        },
        { idPrefix: "v5" }
      );
      const { signal } = controller;
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "hidden") {
            client.track(named("Web Vitals"), report);
            controller.abort();
          }
        },
        { signal }
      );
    },
    teardown() {
      controller.abort();
      vitals?.dispose();
    },
  };
};
