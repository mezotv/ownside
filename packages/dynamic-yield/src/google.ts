import { later } from "@ownside/core/client";
import { isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { globalFunction, pushGlobal } from "./globals.js";
import { decodeText } from "./parameters.js";
import type { Runtime } from "./runtime.js";
import type { Campaign, SmartObject } from "./site.js";

const retryDelay = 100;
type Kind = "action" | "object";
export interface GoogleReport {
  campaign: string;
  controlMethod: Value;
  kind: Kind;
  names: string[];
  object: SmartObject;
}
interface Message {
  action: Value;
  event: string;
  label: string;
}

const controlName = (method: string, names: string[]) =>
  new Map([
    ["explicit", names.length > 1 ? "Multiple variations" : (names[0] ?? "")],
    ["no_action", "No Action"],
    ["random", "Random"],
  ]).get(method);

/** Send one report. Returns whether Google's script was there to take it. */
const send = (campaign: Campaign, { action, event, label }: Message) => {
  switch (campaign.gaScriptType) {
    case "universal": {
      const universal = globalFunction("ga");
      universal?.("send", "event", event, action, label, { nonInteraction: 1 });
      return Boolean(universal);
    }
    case "classic": {
      return pushGlobal("_gaq", [
        "_trackEvent",
        event,
        action,
        label,
        undefined,
        true,
      ]);
    }
    case "tag_manager": {
      const { data_event_name, data_layer_name } =
        campaign.tagManagerData ?? {};
      if (isText(data_layer_name)) {
        pushGlobal(
          data_layer_name,
          {
            event: data_event_name,
            eventAction: action,
            eventCategory: event,
            eventLabel: label,
          },
          { create: true }
        );
      }
      return true;
    }
    case "ga4": {
      const tag = globalFunction("gtag");
      tag?.("event", "DY Event", {
        eventAction: action,
        eventCategory: event,
        eventLabel: label,
      });
      return Boolean(tag);
    }
    default: {
      return true;
    }
  }
};

/** Report shown variations to the Google tag that the campaign names. */
export const createGoogle = ({ consent, data, signal, state }: Runtime) => ({
  report({ campaign: id, controlMethod, kind, names, object }: GoogleReport) {
    const campaign = data.otags?.[id];
    if (!campaign?.gaScriptType) {
      return;
    }
    const usual = kind === "action" ? "DY Smart Action" : "DY Smart Object";
    const event = String(state.isLP) === id ? "DY Landing Page" : usual;
    const shown = names.map((name) =>
      decodeText(object.variations[name]?.name)
    );
    const control = controlMethod
      ? `Control Group: ${controlName(String(controlMethod), shown) ?? ""}`
      : undefined;
    consent.whenAllowed(() => {
      for (const name of shown) {
        const label = `${decodeText(object.name)} (${control ?? name})`;
        const attempt = () => {
          // Google's script can call code of the page, which can withdraw consent.
          if (signal.aborted) {
            return;
          }
          if (!send(campaign, { action: campaign.displayName, event, label })) {
            later(signal, retryDelay, attempt);
          }
        };
        attempt();
      }
    });
  },
});
export type Google = ReturnType<typeof createGoogle>;
