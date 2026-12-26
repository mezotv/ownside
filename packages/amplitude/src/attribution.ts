import { observeRoutes } from "@ownside/core/page";
import { compact, fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { campaignNames, readCampaign } from "./campaign.js";
import type { Campaign } from "./campaign.js";
import { isWithin } from "./domains.js";
import { SpecialEventType } from "./events.js";
import type { AmplitudeEvent } from "./events.js";
import { Identify } from "./identify.js";
import type { AttributionOptions, UrlRule } from "./options.js";
import type { EventPlugin } from "./plugin.js";
import { named } from "./properties.js";
import { storageKey } from "./settings.js";
import type { Settings } from "./settings.js";

type Method = "eventProperty" | "userProperty";

export const usesMethod = (
  { trackingMethod }: AttributionOptions,
  method: Method
) => {
  const chosen = [trackingMethod ?? []]
    .flat()
    .filter((name) => name === "eventProperty" || name === "userProperty");
  return chosen.length > 0
    ? chosen.includes(method)
    : method === "userProperty";
};

const isExcluded = (rules: UrlRule[], domain = "") =>
  rules.some((rule) =>
    rule instanceof RegExp ? domain.search(rule) !== -1 : rule === domain
  );
const lastTwoLabels = (domain = "") => domain.split(".").slice(-2).join(".");
const parametersOf = (campaign: Fields) =>
  JSON.stringify(
    campaignNames
      .filter((name) => !name.startsWith("referr"))
      .map((name) => campaign[name])
  );
const ownDomain = ({ options, topLevelDomain }: Settings) => {
  const domain = options.cookieOptions?.domain || topLevelDomain;
  const plain = domain.replace(/^\./u, "").replace(".", String.raw`\.`);
  return plain ? [new RegExp(`${plain}$`, "u")] : [];
};
const internalCondition = (
  setting: AttributionOptions["excludeInternalReferrers"],
  settings: Settings
) => {
  if (!setting) {
    return;
  }
  const condition =
    setting === true ? "always" : (setting.condition ?? "always");
  if (condition === "always" || condition === "ifEmptyCampaign") {
    return condition;
  }
  settings.loggerProvider.error(
    `Invalid configuration provided for attribution.excludeInternalReferrers: ${JSON.stringify(setting)}`
  );
};

export const mainCampaignKey = (apiKey: string) => storageKey(apiKey, "MKTG");
export const originalCampaignKey = (apiKey: string) =>
  storageKey(apiKey, "MKTG_ORIGINAL");

/** Notices when a visitor arrives from a new campaign, and describes it as user properties. */
export class WebAttribution {
  readonly options: AttributionOptions;
  isPending = false;
  readonly #settings: Settings;
  #current: Campaign = {};

  constructor(options: AttributionOptions, settings: Settings) {
    this.options = options;
    this.#settings = settings;
  }

  async init() {
    const { apiKey, cookieStorage, lastEventTime, sessionTimeout } =
      this.#settings;
    if (this.#settings.optOut) {
      return;
    }
    const originalKey = originalCampaignKey(apiKey);
    // Amplitude's experiment script saves the campaign before it redirects.
    const original = await cookieStorage.get(originalKey);
    if (original) {
      await cookieStorage.remove(originalKey);
    }
    const key = mainCampaignKey(apiKey);
    const previous = await cookieStorage.get(key);
    this.#current = original
      ? Object.fromEntries(
          Object.entries(fieldsOf(original)).map(([name, value]) => [
            name,
            String(value),
          ])
        )
      : readCampaign();
    const isNewSession =
      !lastEventTime || Date.now() - lastEventTime > sessionTimeout;
    if (this.#isNew(previous ? fieldsOf(previous) : undefined, isNewSession)) {
      this.isPending = true;
      if (this.#settings.signal.aborted) {
        return;
      }
      await cookieStorage.set(key, this.#current);
    }
  }

  #isNew(previous: Fields | undefined, isNewSession: boolean) {
    const { referring_domain: domain, ...rest } = this.#current;
    const condition = internalCondition(
      this.options.excludeInternalReferrers,
      this.#settings
    );
    const isInternal =
      domain !== undefined && isWithin(domain, this.#settings.topLevelDomain);
    const { referrer: _, ...parameters } = rest;
    const isEmpty = Object.keys(parameters).length === 0;
    if (
      isInternal &&
      (condition === "always" || (condition === "ifEmptyCampaign" && isEmpty))
    ) {
      return false;
    }
    const excluded = this.options.excludeReferrers ?? ownDomain(this.#settings);
    if (isExcluded(excluded, domain)) {
      return false;
    }
    if (!previous) {
      return true;
    }
    if (!isNewSession && Object.keys(this.#current).length === 0) {
      return false;
    }
    return (
      parametersOf(this.#current) !== parametersOf(previous) ||
      lastTwoLabels(domain) !==
        lastTwoLabels(String(previous.referring_domain ?? ""))
    );
  }

  get startsSession() {
    return this.isPending && Boolean(this.options.resetSessionOnNewCampaign);
  }

  /** The event that stores the campaign on the user. */
  takeEvent(eventId?: number): AmplitudeEvent {
    this.isPending = false;
    const changes = new Identify();
    for (const name of campaignNames) {
      const value = this.#current[name];
      changes.setOnce(
        `initial_${name}`,
        value ?? this.options.initialEmptyValue ?? "EMPTY"
      );
      if (value) {
        changes.set(name, value);
      } else {
        changes.unset(name);
      }
    }
    return {
      event_type: SpecialEventType.IDENTIFY,
      user_properties: changes.getUserProperties(),
      ...(eventId && { event_id: eventId }),
    };
  }
}

const withoutCampaign = new Set<string>([
  SpecialEventType.IDENTIFY,
  SpecialEventType.GROUP_IDENTIFY,
]);
/** Adds the campaign of the current page to every event. */
export const eventAttributionPlugin = (
  options: AttributionOptions
): EventPlugin => {
  let campaign: Campaign = {};
  let controller = new AbortController();
  return {
    execute: (event) =>
      withoutCampaign.has(event.event_type)
        ? event
        : {
            ...event,
            event_properties: compact({
              ...campaign,
              ...event.event_properties,
            }),
          },
    name: "@amplitude/plugin-event-property-attribution-browser",
    async setup(_config, client) {
      // Events that follow a navigation at once come before its fallback event.
      const update = async () => {
        await Promise.resolve();
        campaign = readCampaign();
        if (options.fallbackAttributionEvent) {
          client.track(named("Attribution"), campaign);
        }
      };
      await update();
      controller = new AbortController();
      observeRoutes(controller.signal, ["push", "replace", "pop"], update);
    },
    teardown: () => controller.abort(),
  };
};
