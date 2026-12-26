import { isCallable } from "@ownside/core/callable";
import { every } from "@ownside/core/client";
import { fieldsOf, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isTemplateProduct } from "./aliases.js";
import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { inFuture, MINUTE, SECOND } from "./clock.js";
import { debug } from "./debug.js";
import { EVENTS } from "./events.js";
import { NAMES } from "./names.js";
import type { Settings } from "./settings.js";
import type { Site } from "./site.js";
import { isMissing } from "./text.js";

interface AnalyticsQueue {
  (task: () => void): void;
  (command: string, hit: Fields): void;
  getAll?: () => { get: (name: string) => string }[];
}
declare global {
  interface Window {
    dataLayer?: Fields[];
    ga?: AnalyticsQueue;
  }
}

const kinds = new Map([
  ["camp-step1", "impression"],
  ["camp-step-hit", "impression"],
  ["impression-hit", "impression"],
  ["camp-step1-close", "close"],
  ["camp-join", "join"],
  ["camp-step-click", "join"],
  ["variation-sales", "sales"],
]);
const plurals = new Map([
  ["impression", "impressions"],
  ["join", "joins"],
]);
const always = new Set(["ccp", "purchase", "sendAdAudience"]);

/** Some campaign names are stored as base64 after a five character mark. */
const nameOf = (name = "") =>
  name.includes("|-x-|") ? decodeURIComponent(atob(name.slice(5))) : name;

const actionOf = (campaign: CampaignSettings, type: string, log: Fields) => {
  const joinText = fieldsOf(log.otherProperties).gaJoinText;
  const action = fieldsOf(log.extra).eventAction;
  const isTemplate =
    isTemplateProduct(campaign.pa) &&
    Boolean(fieldsOf(fieldsOf(campaign.pageSettings).locationConfig).frameless);
  let extra: Value = action;
  if (isTemplate && joinText) {
    extra = joinText;
  }
  const suffix = extra ? ` - ${String(extra)}` : "";
  const name = nameOf(campaign.cn);
  return type === "ccp"
    ? `${name}${suffix}`
    : `${name}-${plurals.get(type) ?? type}-${campaign.pa.replaceAll("-", "")}${suffix}`;
};

/** The second edition tells the debug log each time that it starts. */
export const announceEdition = ({ analytics, partner }: Settings) => {
  if (analytics === "v2") {
    debug(`GA v2 ${partner.gaV2Active ? "enabled" : "disabled"}`);
  }
};

/** Copy campaign logs to Google Analytics, for the events that a campaign allows. */
export const createAnalytics = (site: Site, campaigns: Campaigns) => {
  const settings = site.settings.misc.analyticsSettings;
  const waiting: Fields[] = [];
  let stop: AbortController | undefined;
  let attempts = 0;
  const isSecond = site.settings.analytics === "v2";
  const isOff = isSecond && !site.settings.partner.gaV2Active;
  const isAvailable = () =>
    settings.gaDataLayerIsActive
      ? Array.isArray(window.dataLayer)
      : isCallable(window.ga);

  const labelOf = (log: Fields, id: string) => {
    const builder = campaigns.builderOf(id) ?? 0;
    const ratios = campaigns
      .variations(builder)
      .filter(({ vi }) => String(vi) === id)
      .map(({ ratio }) => ` - Variation Ratio: ${ratio}%`);
    return `${String(log.orderId || `(builder ID: ${builder})`)}${ratios.join("")}`;
  };
  const trackerCommand = () => {
    if (!settings.customTrackerNameIsActive) {
      return "send";
    }
    const name = window.ga?.getAll?.()[0]?.get("name");
    return settings.customTrackerName || (name ? `${name}.send` : "send");
  };
  const pushToLayer = (hit: Fields) => {
    const names = settings.gaDataLayerSettings ?? {};
    if (!names.eventName || !names.eventCategory || !names.eventAction) {
      return;
    }
    window.dataLayer?.push({
      event: names.eventName,
      ...Object.fromEntries([
        [names.eventCategory, hit.eventCategory],
        [names.eventAction, hit.eventAction],
        ...(isMissing(names.eventLabel)
          ? []
          : [[names.eventLabel, hit.eventLabel]]),
        ...(isMissing(names.eventValue)
          ? []
          : [[names.eventValue, hit.eventValue]]),
      ]),
    });
  };
  /** The page can create its data layer after the tag starts. */
  const waitForLayer = () => {
    if (stop) {
      return;
    }
    const controller = new AbortController();
    stop = controller;
    every(AbortSignal.any([site.signal, controller.signal]), SECOND, () => {
      if (Array.isArray(window.dataLayer)) {
        for (const hit of waiting.splice(0)) {
          pushToLayer(hit);
        }
      }
      attempts += 1;
      if (Array.isArray(window.dataLayer) || attempts >= 10) {
        controller.abort();
        stop = undefined;
        attempts = 0;
      }
    });
  };
  const pass = (hit: Fields) => {
    if (settings.gaDataLayerIsActive) {
      pushToLayer(hit);
    } else {
      window.ga?.(() => window.ga?.(trackerCommand(), hit));
    }
  };
  const backup = () => listOf(site.store.get(NAMES.analyticsBackup));
  /** The second edition also keeps its hits when the visitor opens another page. */
  const waitForTag = () => {
    stop?.abort();
    const controller = new AbortController();
    stop = controller;
    let left = 10;
    every(AbortSignal.any([site.signal, controller.signal]), SECOND, () => {
      if (isAvailable()) {
        for (const hit of backup()) {
          pass(fieldsOf(hit));
        }
        site.store.remove(NAMES.analyticsBackup);
      }
      if (isAvailable() || left === 0) {
        controller.abort();
      }
      left -= 1;
    });
  };
  const deliver = (hit: Fields) => {
    if (isOff) {
      return;
    }
    site.bus.dispatch(EVENTS.googleAnalytics, hit);
    if (isSecond) {
      if (isAvailable()) {
        pass(hit);
      } else {
        site.store.set(NAMES.analyticsBackup, [...backup(), hit], {
          expires: inFuture(5 * MINUTE),
        });
        waitForTag();
      }
      return;
    }
    if (!settings.gaDataLayerIsActive) {
      if (isCallable(window.ga)) {
        window.ga(() => window.ga?.(trackerCommand(), hit));
      }
      return;
    }
    if (Array.isArray(window.dataLayer)) {
      pushToLayer(hit);
      return;
    }
    waiting.push(hit);
    waitForLayer();
  };
  const analytics = {
    /** Tell Google Analytics about an order. */
    purchase() {
      if (settings.sendEventOnPurchase && !site.flow.analyticsOnly) {
        announceEdition(site.settings);
        deliver({
          campaignId: "",
          eventAction: "ins-purchase-confirmation",
          eventCategory: "INSIDER",
          eventValue: 1,
          hitType: "event",
          nonInteraction: settings.gaNonInteraction,
          type: "purchase",
        });
      }
    },
    send(log: Fields) {
      const id = String(log.campId || log.campaignId || "");
      const type = kinds.get(String(log.type)) ?? String(log.type);
      const campaign = campaigns.get(id);
      const allowed =
        always.has(type) || fieldsOf({ ...campaign?.gaEvents })[type] === true;
      if (campaign && allowed) {
        deliver({
          eventAction: actionOf(campaign, type, log),
          eventCategory: "INSIDER",
          eventLabel: labelOf(log, id),
          eventValue: Math.round(Number(log.convertedPrice) || 0),
          hitType: "event",
          nonInteraction: settings.gaNonInteraction,
        });
      }
    },
    start() {
      if (site.flow.analyticsOnly || isOff) {
        return;
      }
      if (isSecond && backup().length > 0) {
        waitForTag();
      }
      site.bus.on<Fields>(site.signal, EVENTS.logSent, (log) => {
        if (log.campId || log.campaignId) {
          analytics.send(log);
        }
      });
    },
  };
  return analytics;
};
export type Analytics = ReturnType<typeof createAnalytics>;
