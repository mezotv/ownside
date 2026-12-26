import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { IntegrationContext } from "./context.js";

interface OptimizelyState {
  getExperimentStates: (filter: {
    isActive: boolean;
  }) => Record<string, Fields>;
}
interface Globals extends Window {
  optimizely?: { get?: (name: "state") => OptimizelyState };
}

/** Report the experiments that this page takes part in. */
export const linkOptimizely = ({ bus, events }: IntegrationContext) => {
  const host: Globals = window;
  const report = () => {
    const states = host.optimizely
      ?.get?.("state")
      .getExperimentStates({ isActive: true });
    for (const [experimentId, { variation }] of Object.entries(states ?? {})) {
      events.track(
        "A/B Testing Experiment Detected",
        { experimentId, variationId: fieldsOf(variation).id },
        { namespace: "optimizely" }
      );
    }
  };
  if (host.optimizely) {
    bus.on("Event Tracked", ({ name }) => {
      if (name === "Page Viewed") {
        report();
      }
    });
    report();
  }
};
