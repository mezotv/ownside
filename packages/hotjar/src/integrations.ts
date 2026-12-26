import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { forwardAnalytics, shareVisitor } from "./analytics.js";
import type { Tracker } from "./analytics.js";
import { readRaw } from "./cookies.js";
import type { Site } from "./settings.js";
import type { Signals } from "./signals.js";
import { waitUntil } from "./wait.js";

interface Experiment {
  experimentName: string;
  isInExperimentHoldback: boolean;
  variation: { id: string; name: string | null };
}
interface OptimizelyState {
  getExperimentStates: (filter: {
    isActive: boolean;
  }) => Record<string, Experiment>;
}
interface Optimizely {
  get?: (name: "data" | "state") => OptimizelyState | undefined;
  push?: (command: {
    filter: { name: string };
    handler: (event: { name?: string }) => void;
    type: "addListener";
  }) => void;
}
interface MixpanelPayload {
  event: string;
}
type MixpanelHook = (payload: MixpanelPayload) => MixpanelPayload;
interface Mixpanel {
  config?: { hooks?: { before_send_events?: MixpanelHook } };
  set_config?: (config: {
    hooks: { before_send_events: MixpanelHook | undefined };
  }) => void;
}
interface Campaign {
  data?: { caname?: string; vaname?: string };
  type?: string;
}
interface Partners extends Window {
  ABTasty?: {
    hitServiceNotifierSubscribe?: (
      receive: (campaign: Campaign) => void,
      type: "CAMPAIGN",
      options: { withHitHistory: boolean }
    ) => void;
  };
  KM?: { i?: () => string };
  mixpanel?: Mixpanel;
  optimizely?: Optimizely;
  ub?: { page?: { name: string; variantId?: string } };
}

export interface IntegrationHooks {
  event: (name: string) => void;
  identify: (attributes: Fields) => void;
  signals: Signals;
  visitorId: string;
}

const slug = (name: Value) => textOf(name)?.replaceAll(/[\W_]+/gu, "-") ?? "";

/** Connect Hotjar with the other tools that the site settings name. */
export const createIntegrations = (
  signal: AbortSignal,
  site: Site,
  { event, identify, signals, visitorId }: IntegrationHooks
) => {
  const host: Partners = window;
  const enabled = (name: string, option: string) =>
    Boolean(fieldsOf(site.integrations[name])[option]);
  let started = false;
  let subscription = 0;
  let setTracker: ((tracker: Tracker) => void) | undefined;

  const tagOptimizely = () => {
    const experiments = host.optimizely
      ?.get?.("state")
      ?.getExperimentStates({ isActive: true });
    for (const experiment of Object.values(experiments ?? {})) {
      const { experimentName, isInExperimentHoldback, variation } = experiment;
      const experimentId = `${isInExperimentHoldback ? "HB_" : ""}${experimentName}`;
      const variantId = variation.name || variation.id;
      signals.signal("exp.opt", { experimentId, variantId });
      event(`${experimentId}/${variantId}`);
    }
  };
  const watchOptimizely = () => {
    const { optimizely } = host;
    if (optimizely?.get?.("state") && optimizely.get("data")) {
      optimizely.push?.({
        filter: { name: "campaignDecided" },
        handler({ name }) {
          if (name === "applied" && !signal.aborted) {
            tagOptimizely();
          }
        },
        type: "addListener",
      });
    }
  };

  const tagUnbounce = () => {
    const page = host.ub?.page;
    if (page?.variantId !== undefined) {
      signals.signal("exp.ub", {
        experimentId: page.name,
        variantId: page.variantId,
      });
      event(`${slug(page.name)}-variant-${page.variantId}`);
    }
  };

  const watchMixpanel = () =>
    waitUntil(
      signal,
      () => host.mixpanel?.set_config !== undefined,
      3000,
      5,
      () => {
        const { mixpanel } = host;
        const previous = mixpanel?.config?.hooks?.before_send_events;
        mixpanel?.set_config?.({
          hooks: {
            before_send_events(payload) {
              previous?.(payload);
              const name = slug(payload.event);
              event(`MP_${name}`);
              signals.signal("int.mp", { event: name });
              return payload;
            },
          },
        });
        signal.addEventListener(
          "abort",
          () =>
            mixpanel?.set_config?.({ hooks: { before_send_events: previous } }),
          { once: true }
        );
      }
    );

  const watchHubspot = () =>
    waitUntil(
      signal,
      () => readRaw("hubspotutk") !== undefined,
      5000,
      5,
      () => {
        const utk = readRaw("hubspotutk");
        if (utk !== undefined) {
          signals.signal("int.hubspot", { utk });
        }
      }
    );

  /** AB Tasty repeats earlier campaigns for each subscription, so use only the newest. */
  const tagTasty = () => {
    subscription += 1;
    const current = subscription;
    waitUntil(
      signal,
      () => host.ABTasty?.hitServiceNotifierSubscribe !== undefined,
      2000,
      10,
      () =>
        host.ABTasty?.hitServiceNotifierSubscribe?.(
          ({ data, type }) => {
            if (
              type === "CAMPAIGN" &&
              data?.caname &&
              data.vaname &&
              current === subscription &&
              !signal.aborted
            ) {
              signals.signal(
                "exp.abt",
                { experimentId: data.caname, variantId: data.vaname },
                true
              );
              event(slug(`${data.caname}-${data.vaname}`));
            }
          },
          "CAMPAIGN",
          { withHitHistory: true }
        )
    );
  };

  const shareKissmetrics = () =>
    waitUntil(
      signal,
      () => host.KM?.i !== undefined,
      5000,
      5,
      () => {
        const id = host.KM?.i?.();
        if (id !== undefined) {
          identify({ kissmetrics_id: id });
        }
      }
    );

  return {
    /** Start the integrations. Later page views repeat the tags of running experiments. */
    run() {
      const first = !started;
      started = true;
      if (enabled("optimizely", "tag_recordings")) {
        if (first) {
          watchOptimizely();
        }
        tagOptimizely();
      }
      if (first && enabled("google_analytics", "tag_sessions")) {
        forwardAnalytics(signal, { event, signals });
      }
      if (first && enabled("google_analytics", "send_hotjar_id")) {
        setTracker = shareVisitor(signal, visitorId);
      }
      if (enabled("unbounce", "tag_recordings")) {
        tagUnbounce();
      }
      if (first && enabled("mixpanel", "send_events")) {
        watchMixpanel();
      }
      if (
        enabled("hubspot", "enabled") &&
        enabled("hubspot", "send_recordings")
      ) {
        watchHubspot();
      }
      if (enabled("abtasty", "tag_recordings")) {
        tagTasty();
      }
      if (enabled("kissmetrics", "send_user_id")) {
        shareKissmetrics();
      }
    },
    setTracker: (tracker: Tracker) => setTracker?.(tracker),
  };
};
export type Integrations = ReturnType<typeof createIntegrations>;
