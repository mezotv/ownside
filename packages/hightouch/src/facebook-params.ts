import type { AnalyticsClient } from "@ownside/analytics-js/client";
import { everyEvent } from "@ownside/analytics-js/plugin";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { within } from "@ownside/analytics-js/timing";

import { collectIdentifiers, readIdentifier } from "./facebook-cookies.js";

const limit = 2000;

/** Add Meta's click and browser identifiers to the context of every event. */
export const facebookParameters = (): Plugin<AnalyticsClient> => {
  let collected = false;
  const collect = async (signal: AbortSignal) => {
    try {
      await collectIdentifiers(signal);
      collected = true;
    } catch (error) {
      console.warn("Failed to collect the Facebook parameters:", error);
    }
  };
  return {
    isLoaded: () => collected,
    async load(_context, client) {
      const collecting = collect(client.signal);
      await client.queue.criticalTasks.run(async () => {
        try {
          await within(collecting, limit);
        } catch {
          // Events continue without the parameters.
        }
      });
    },
    name: "Facebook Parameters",
    type: "enrichment",
    version: "0.1.0",
    ...everyEvent((context) => {
      if (collected) {
        const fbc = readIdentifier("_fbc");
        const fbp = readIdentifier("_fbp");
        Object.assign(
          context.event.context,
          fbc ? { fbc } : {},
          fbp ? { fbp } : {}
        );
      }
      return context;
    }),
  };
};
