import { lazily } from "./lazy.js";
import type {
  Action,
  Audience,
  Campaign,
  EventDefinition,
  Experiment,
  Group,
  PageDefinition,
  Variation,
} from "./project.js";
import type { Runtime } from "./runtime.js";
import { clientName, clientVersion } from "./tracker.js";

export interface DataApi {
  accountId: string;
  audiences: Record<string, Audience>;
  campaigns: Record<string, Campaign>;
  clientName: string;
  clientVersion: string;
  dcpServiceId: string | null;
  events: Record<string, EventDefinition>;
  experiments: Record<string, Experiment>;
  groups: Record<string, Group>;
  pages: Record<string, PageDefinition>;
  projectId: string;
  revision: string;
  snippetId: string | null;
  variations: Record<string, Variation>;
}

/** The `data` module, which describes the published project. */
export const readProject = (runtime: Runtime): DataApi => {
  const { catalog } = runtime;
  const campaigns: Record<string, Campaign> = {};
  const experiments: Record<string, Experiment> = {};
  const variations: Record<string, Variation> = {};
  const addVariation = (source: Variation) =>
    lazily(
      runtime,
      variations,
      source.id,
      { group: "variationMap", name: "byId" },
      () => {
        const actions = (): Action[] =>
          (source.actions ?? []).map((action) => ({
            ...action,
            changes: [...(action.changes ?? [])],
          }));
        const copy = { ...source };
        return lazily(
          runtime,
          copy,
          "actions",
          { group: "variation" },
          actions
        );
      }
    );
  const addExperiment = (source: Experiment) => {
    lazily(
      runtime,
      experiments,
      source.id,
      { group: "experimentMap", name: "byId" },
      () => {
        const copy = { ...source };
        const place = { group: "experiment" };
        lazily(runtime, copy, "changes", place, () => [
          ...(source.changes ?? []),
        ]);
        return lazily(runtime, copy, "variations", place, () =>
          source.variations.flatMap(({ id }) => variations[id] ?? [])
        );
      }
    );
    for (const variation of source.variations) {
      addVariation(variation);
    }
  };
  for (const source of Object.values(catalog.campaigns)) {
    lazily(
      runtime,
      campaigns,
      source.id,
      { group: "campaignMap", name: "byId" },
      () => {
        const copy = { ...source };
        const place = { group: "campaign" };
        lazily(runtime, copy, "changes", place, () => [
          ...(source.changes ?? []),
        ]);
        return lazily(runtime, copy, "experiments", place, () =>
          source.experiments.flatMap(({ id }) => experiments[id] ?? [])
        );
      }
    );
    for (const experiment of source.experiments) {
      addExperiment(experiment);
    }
  }
  return {
    accountId: catalog.accountId,
    audiences: catalog.audiences,
    campaigns,
    clientName,
    clientVersion,
    dcpServiceId: catalog.dcpServiceId ?? null,
    events: catalog.events,
    experiments,
    groups: catalog.groups,
    pages: catalog.pages,
    projectId: catalog.projectId,
    revision: catalog.revision,
    snippetId: catalog.snippetId ?? null,
    variations,
  };
};
