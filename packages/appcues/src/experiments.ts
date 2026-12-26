import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageEvent } from "./events.js";
import type { Hub } from "./hub.js";

export type ContentKind = "experience" | "flow";

/** Which content the visitor's experiment groups may see. */
export const createExperiments = (hub: Hub) => {
  let known = new Map<string, Fields>();
  hub.notices.cleared.on(hub.signal, () => {
    known = new Map();
  });
  const isControl = (kind: ContentKind, id: string) =>
    known.get(`${kind}:${id}`)?.group === "control";
  return {
    /** Report the visitor's group at the moment content shows, or would show. */
    enter(kind: ContentKind, id: string) {
      const experiment = known.get(`${kind}:${id}`);
      if (experiment) {
        const { experiment_id: experimentId, group } = experiment;
        hub.report(
          textOf(experiment.flow_id) ?? id,
          pageEvent("experiment_entered", { experimentId, group })
        );
      }
    },
    isControl,
    save(experiments: Fields[]) {
      for (const experiment of experiments) {
        const { experience_id: experience, flow_id: flow } = experiment;
        if (flow) {
          known.set(`flow:${String(flow)}`, experiment);
        }
        if (experience) {
          known.set(`experience:${String(experience)}`, experiment);
        }
      }
    },
  };
};
export type Experiments = ReturnType<typeof createExperiments>;
