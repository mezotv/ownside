import { createApplier } from "./changes.js";
import { toError } from "./emitter.js";
import type { Campaign, PageDefinition } from "./project.js";
import type { ActionItem, Decision } from "./records.js";
import type { Runtime } from "./runtime.js";

/** The changes of a campaign, of the chosen experiment and of its variation. */
export const actionsOf = (
  campaign: Campaign,
  { experimentId, variationId }: Decision
): ActionItem[] => {
  const layerId = campaign.id;
  const items: ActionItem[] = [];
  if (campaign.changes) {
    items.push({
      changeSet: campaign.changes,
      id: `layerId:${layerId}`,
      layerId,
      type: "layer",
    });
  }
  const experiment = campaign.experiments.find(({ id }) => id === experimentId);
  if (!experiment) {
    return items;
  }
  if (experiment.changes) {
    items.push({
      changeSet: experiment.changes,
      experimentId: experiment.id,
      id: `experimentId:${experiment.id}`,
      layerId,
      type: "experiment",
    });
  }
  const variation = experiment.variations.find(({ id }) => id === variationId);
  for (const { changes, pageId } of variation?.actions ?? []) {
    items.push({
      changeSet: changes,
      experimentId: experiment.id,
      id: `${experiment.id}:${variationId}:${pageId}`,
      layerId,
      pageId,
      type: "variation",
      variationId: String(variationId),
    });
  }
  return items;
};

/** Create the changes. A redirect announces itself here, before tracking. */
export const prepareAction = (runtime: Runtime, action: ActionItem) => {
  const { actions, log } = runtime;
  const appliers = actions[action.id] ?? {};
  actions[action.id] = appliers;
  const startTime = Date.now();
  for (const change of action.changeSet) {
    if (change.src) {
      log.error("Changes in separate files are not supported", change.id);
    } else if (!appliers[change.id]) {
      appliers[change.id] = createApplier(change, {
        action,
        runtime,
        startTime,
      });
    }
  }
};

/** Apply changes in the order of their dependencies. One failure stays alone. */
export const applyAction = async (runtime: Runtime, action: ActionItem) => {
  const { actions, log, signal } = runtime;
  const changes = new Map(
    action.changeSet.map((change) => [change.id, change])
  );
  const started = new Map<string, Promise<void>>();
  const start = async (id: string, path: string[]) => {
    const change = changes.get(id);
    if (!change || path.includes(id)) {
      log.warn("A change is missing or depends on itself", id);
      return;
    }
    const applyOne = async () => {
      const { dependencies = [] } = change;
      const waiting = dependencies.map((name) => start(name, [...path, id]));
      await Promise.all(waiting);
      if (signal.aborted) {
        return;
      }
      try {
        await actions[action.id]?.[id]?.apply();
      } catch (error) {
        log.error("Failed to apply a change", id, toError(error));
      }
    };
    const work = started.get(id) ?? applyOne();
    started.set(id, work);
    await work;
  };
  await Promise.all(action.changeSet.map(({ id }) => start(id, [])));
};

/** Stop the changes of a page, and take them back when the page asks for it. */
export const releaseActions = (runtime: Runtime, page: PageDefinition) => {
  const { actions, log } = runtime;
  for (const [id, appliers] of Object.entries(actions)) {
    if (id.split(":")[2] !== page.id) {
      continue;
    }
    for (const applier of Object.values(appliers).toReversed()) {
      try {
        applier.cancel?.();
        if (page.undoOnDeactivation) {
          applier.undo?.();
        }
      } catch (error) {
        log.error("Failed to undo a change", toError(error));
      }
    }
    // oxlint-disable-next-line typescript/no-dynamic-delete -- The record is keyed by action.
    delete actions[id];
  }
};
