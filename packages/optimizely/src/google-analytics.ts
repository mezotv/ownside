import { every } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Relay } from "./records.js";
import { settingsOf } from "./relay.js";
import type { Runtime } from "./runtime.js";

const integration = "google_analytics_4";
const names = {
  decision: "optimizely_decision",
  impression: "experience_impression",
};

export interface Experience {
  decision: Fields;
  impression: Fields;
  usesTagManager: boolean;
}
interface AnalyticsPage {
  dataLayer?: Fields[];
  gtag?: (command: "event", name: string, fields: Fields) => void;
}
const page = (): AnalyticsPage => {
  const scope: object = globalThis;
  // SAFETY: These are the documented globals of Google's own tags.
  return scope as AnalyticsPage;
};

const sendByTagManager = ({ decision, impression }: Experience) => {
  const host = page();
  host.dataLayer ||= [];
  host.dataLayer.push(
    { event: names.impression, ...impression },
    { event: names.decision, ...decision }
  );
};
/** Wait up to ten seconds for the page to define `gtag`. */
const sendByTag = (runtime: Runtime, { decision, impression }: Experience) => {
  let attempts = 0;
  const send = () => {
    const { gtag } = page();
    gtag?.("event", names.impression, impression);
    gtag?.("event", names.decision, decision);
    return Boolean(gtag);
  };
  if (send()) {
    return;
  }
  const stop = every(runtime.signal, 200, () => {
    attempts += 1;
    if (attempts > 50 || send()) {
      stop();
    }
  });
};
/** Pass waiting decisions on, unless the page holds events back. */
export const flushExperiences = (runtime: Runtime) => {
  if (!runtime.tracker.canSend) {
    return;
  }
  for (const experience of runtime.experiences.splice(0)) {
    // Pages install gtag late, so sending never blocks the activation.
    queueMicrotask(() => {
      if (runtime.signal.aborted) {
        return;
      }
      if (experience.usesTagManager) {
        sendByTagManager(experience);
      } else {
        sendByTag(runtime, experience);
      }
    });
  }
};

/** Report a decision to Google Analytics 4 when the campaign asks for it. */
export const trackExperience = (
  runtime: Runtime,
  relay: Relay,
  isHoldback: boolean
) => {
  const settings = settingsOf(relay, integration);
  const { experimentId, variationId } = relay;
  if (!settings || !experimentId || !variationId) {
    return;
  }
  const project = fieldsOf(runtime.catalog.integrations[integration]);
  const campaign = `${relay.layerName} (${relay.layerId})`;
  const experiment = `${relay.experimentName} (${experimentId})`;
  const variation = `${relay.variationName} (${variationId})`;
  const isPersonalization = relay.layerPolicy === "equal_priority";
  const parts = [
    [relay.layerId, relay.layerName],
    [experimentId, relay.experimentName],
    [variationId, relay.variationName],
  ].map(([id, name]) => `${id}(${name})`);
  runtime.experiences.push({
    // oxlint-disable-next-line sort-keys -- Analytics reports list the fields in this order.
    decision: {
      ...(isPersonalization
        ? { Campaign: campaign }
        : { Experiment: experiment }),
      Variation: variation,
      Holdback: isHoldback,
    },
    // oxlint-disable-next-line sort-keys -- Analytics reports list the fields in this order.
    impression: {
      exp_variant_string: `OPT-${parts.slice(isPersonalization ? 0 : 1).join("-")}`,
      Holdback: isHoldback,
    },
    usesTagManager:
      project["global_is_use_gtm"] === "on" ||
      settings["is_using_gtm"] === "on",
  });
  flushExperiences(runtime);
};
