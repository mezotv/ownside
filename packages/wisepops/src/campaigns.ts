import type { CallbackDetail, Callbacks } from "./callbacks.js";
import { reportToGoogle } from "./google.js";
import type { Logger } from "./logger.js";
import { nextTask } from "./network.js";
import type { PageData } from "./page-data.js";
import { flatten } from "./properties.js";
import { isPersistent, slotWeight } from "./scenario.js";
import type { Scenario } from "./scenario.js";
import type { CampaignId, CampaignType } from "./session.js";
import type { State } from "./state.js";
import type { Tracking } from "./tracking.js";
import type { Triggers } from "./triggers.js";

/** One classic campaign that can appear on the page. */
export interface CampaignBundle {
  destroy: () => void;
  isControlGroup?: boolean;
  popupId: CampaignId;
  start: () => void;
  version?: number | string;
}
export type OpenCampaign = (
  scenario: Scenario,
  hash: string
) => CampaignBundle | Promise<CampaignBundle | undefined> | undefined;

interface Slot {
  bundle?: CampaignBundle;
  cancel?: () => void;
  scenario: Scenario;
  stop?: () => void;
}
/** How many campaigns of one type fit on a page. */
const room: Record<CampaignType, number> = {
  bar: 1,
  embed: Number.POSITIVE_INFINITY,
  popup: 1,
  sticky: 1,
};
const longestLabel = 100;
/** Keep the ID at the end of a label that Google Analytics would cut. */
const label = (name: string, id: number | string) =>
  `${name.slice(0, longestLabel - String(id).length - 1)}:${id}`;

interface Parts {
  callbacks: Callbacks;
  logger: Logger;
  open: OpenCampaign;
  pageData: PageData;
  state: State;
  tracking: Tracking;
  triggers: Triggers;
}

/** The campaigns that are loading or on the page. */
export const createCampaigns = ({
  callbacks,
  logger,
  open,
  pageData,
  state,
  tracking,
  triggers,
}: Parts) => {
  const slots = new Map<string, Slot>();
  const loading = new Set<string>();
  const exposed = new Set<string>();
  const { properties, session } = state;
  const info = (id: CampaignId, message: string) =>
    logger.log("info", `Campaign ${id}: ${message}`);
  const loaded = (id: CampaignId) =>
    slots.get(String(id))?.bundle !== undefined;
  const occupied = (scenario: Scenario) => {
    const weight = slotWeight(scenario);
    const others = [...slots]
      .filter(
        ([id, slot]) =>
          id !== String(scenario.id) && slot.scenario.type === scenario.type
      )
      .reduce((sum, [, slot]) => sum + slotWeight(slot.scenario), 0);
    return weight !== 0 && others + weight > room[scenario.type];
  };
  const remove = (id: string) => {
    const slot = slots.get(id);
    slot?.bundle?.destroy();
    slot?.stop?.();
    slot?.cancel?.();
    slots.delete(id);
  };
  const expose = (scenario: Scenario) => {
    const experiment = pageData.experiment(scenario.id);
    const key = String(experiment?.campaignId);
    if (!experiment || !slots.has(String(scenario.id)) || exposed.has(key)) {
      return;
    }
    exposed.add(key);
    const { campaignId, campaignName, variationId, variationLabel } =
      experiment;
    const isControl = variationId < 0;
    reportToGoogle("wisepops_experiment_exposure", {
      experiment: label(campaignName, campaignId),
      is_control: String(isControl),
      variant: label(variationLabel, variationId),
    });
    callbacks.dispatch("experiment-exposure", {
      campaign: { id: campaignId, name: campaignName },
      isControl,
      popup: { id: scenario.id },
      variant: { id: variationId, label: variationLabel },
    });
  };
  const control = (scenario: Scenario): CampaignBundle => {
    const { campaignId, id, showTab, type } = scenario;
    return {
      destroy: () => info(id, "the control group ended"),
      isControlGroup: true,
      popupId: id,
      start() {
        info(id, "the control group started");
        triggers.whenFired(scenario, () => {
          if (showTab !== "before_popup") {
            tracking.count(id, {
              details: { is_control_group: true },
              silent: true,
              type,
            });
            return;
          }
          const detail: CallbackDetail = {
            is_control_group: true,
            location: pageData.location(),
            popup: { id, ...(campaignId !== undefined && { campaignId }) },
            properties: flatten(properties.all()),
          };
          callbacks.dispatch("before-tab-display", detail, {
            cancelable: true,
          });
        });
      },
      version: 1,
    };
  };
  const register = (bundle: CampaignBundle) => {
    const slot = slots.get(String(bundle.popupId));
    if (slot) {
      slot.bundle = bundle;
    } else {
      bundle.destroy();
    }
  };
  const fetchBundle = async (scenario: Scenario, hash: string) => {
    const key = String(scenario.id);
    loading.add(key);
    try {
      // The original loads code here, so its other tasks always come first.
      await nextTask();
      const bundle = slots.has(key) ? await open(scenario, hash) : undefined;
      if (bundle) {
        register(bundle);
        if (slots.get(key)?.bundle === bundle) {
          bundle.start();
        }
      }
    } catch (error) {
      logger.log(
        "error",
        `Campaign ${key} failed: ${error instanceof Error ? error.message : ""}`
      );
    } finally {
      loading.delete(key);
    }
  };
  const load = async (scenario: Scenario, hash: string) => {
    const { id } = scenario;
    const key = String(id);
    const current = slots.get(key);
    if (current?.bundle) {
      current.bundle.start();
      return;
    }
    if (current?.cancel) {
      info(id, "already loading, the duplicate was skipped");
      return;
    }
    if (occupied(scenario)) {
      info(id, "another campaign took its place");
      return;
    }
    const cancelled = Promise.withResolvers<null>();
    const slot: Slot = {
      cancel: () => cancelled.reject(new Error("cancelled")),
      scenario,
    };
    slots.set(key, slot);
    // The race below may already be over when the campaign is removed.
    Promise.allSettled([cancelled.promise]);
    try {
      await triggers.prepared(scenario, cancelled.promise);
    } catch {
      info(id, "loading was cancelled");
      return;
    }
    if (slots.get(key) !== slot) {
      return;
    }
    if (pageData.experiment(id)) {
      slot.stop = triggers.whenFired(scenario, () => expose(scenario));
    }
    if (scenario.isControl) {
      slot.bundle = control(scenario);
      slot.bundle.start();
    } else if (!slot.bundle && !loading.has(key)) {
      await fetchBundle(scenario, hash);
    }
  };
  tracking.onDisplay(() => {
    const shown = session.data().popups;
    for (const [id, { scenario }] of slots) {
      const { sessionDisplayLimit: limit } = scenario;
      if (
        limit !== undefined &&
        !scenario.triggers.every(isPersistent) &&
        !(id in shown) &&
        Object.keys(shown).length >= limit
      ) {
        info(id, "dropped, the visit reached its display limit");
        remove(id);
      }
    }
  });
  return {
    destroyAll() {
      for (const id of slots.keys()) {
        remove(id);
      }
    },
    has: (id: CampaignId) => slots.has(String(id)),
    /** Whether a campaign is on the page or its code is on the way. */
    isBusy: (id: CampaignId) => loaded(id) || loading.has(String(id)),
    load,
    loaded,
    occupied,
    register,
    /** Give up a reserved place. */
    release(id: CampaignId) {
      const slot = slots.get(String(id));
      if (slot && !slot.bundle && !slot.cancel) {
        slots.delete(String(id));
      }
    },
    /** Remove every campaign that a check selects. */
    removeWhere(check: (id: string, type: CampaignType) => boolean) {
      for (const [id, { scenario }] of slots) {
        if (check(id, scenario.type)) {
          remove(id);
        }
      }
    },
    /** Keep a place while a campaign waits for its element. */
    reserve(scenario: Scenario) {
      const slot = slots.get(String(scenario.id));
      if (!slot?.bundle && !slot?.cancel) {
        slots.set(String(scenario.id), { scenario });
      }
    },
  };
};
export type Campaigns = ReturnType<typeof createCampaigns>;
