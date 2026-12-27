import { isFields, isFlag, listOf } from "@ownside/core/values";

import { consentFields, developerIds } from "./advertising-consent.js";
import { releaseOf } from "./context.js";
import type { Context } from "./context.js";
import { cookieValues } from "./cookies.js";
import { encodeFlags } from "./encoding.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import type { Visit } from "./identity.js";
import { hostOf, linkerSettings, matchesDomain } from "./linker-settings.js";
import { serverFields } from "./server-container.js";
import type { AnalyticsSettings } from "./settings.js";
import { isWebAddress, patternOf, textOfValue } from "./values.js";

/** Numbered facts about a hit, which Google uses for its own reports. */
export const facts = {
  automatic: 14,
  burstLimit: 26,
  created: 11,
  dailyLimit: 25,
  early: 18,
  excludedReferrer: 4,
  form: 8,
  internal: 3,
  modified: 2,
  previousCookie: 33,
  repeatedConfig: 17,
  sessionCookie: 34,
  signals: 37,
  signalsEnabled: 38,
  source: 1,
};

export type PropertySettings = AnalyticsSettings & { property: string };

const appliesIn = (
  regions: true | readonly string[] | undefined,
  { country = "", region = "" }: Context["place"]
) =>
  regions === true ||
  (regions ?? []).some((name) => name === country || name === region);

const plainHost = /^[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:\/|$)/u;
/** The base of a collection address. A host on its own is reached over HTTPS. */
const baseOf = (event: TagEvent, name: string) => {
  const text = textOfValue(valueOf(event, name));
  if (text === "/") {
    return location.origin;
  }
  return (plainHost.test(text) ? `https://${text}` : text).replace(/\/$/u, "");
};
export const containerOf = (event: TagEvent) =>
  baseOf(event, "server_container_url");
const transportOf = (event: TagEvent) => baseOf(event, "transport_url");

/** Whether the server that an event names, if any, has an address for requests. */
export const isDeliverable = (event: TagEvent) => {
  const custom = containerOf(event) || transportOf(event);
  return custom === "" || isWebAddress(custom);
};

/** Whether this hit may join the visit with a signed-in Google user. */
export const signalsOf = (
  { place }: Pick<Context, "place">,
  { googleSignals, regionalPrivacy }: PropertySettings,
  event: TagEvent
) => {
  const enabled = googleSignals === true;
  const permitted =
    !appliesIn(regionalPrivacy?.googleSignals, place) &&
    valueOf(event, "allow_google_signals") !== false;
  return { active: enabled && permitted, enabled, permitted };
};

const trafficOf = (event: TagEvent, internal?: string) => {
  const match = listOf(valueOf(event, "internal_traffic_results")).find(
    (result) => isFields(result) && Boolean(result.rule_result)
  );
  return isFields(match) ? textOfValue(match.traffic_type) : internal;
};

const excludesReferrer = (
  event: TagEvent,
  linked: boolean,
  { linkedDomains }: PropertySettings
) => {
  const host = hostOf(
    textOfValue(valueOf(event, "page_referrer")) || event.page.referrer
  );
  const exclusions = valueOf(event, "referral_exclusion_definition");
  return (
    (linked &&
      matchesDomain(host, linkerSettings(event, linkedDomains).domains)) ||
    (isFields(exclusions) &&
      listOf(exclusions.include_conditions).some((condition) =>
        patternOf(condition)?.test(host)
      ))
  );
};

const deviceFields = (
  { environment, place }: Context,
  { regionalPrivacy }: PropertySettings,
  event: TagEvent
): Query => {
  const regional = appliesIn(regionalPrivacy?.deviceAndGeo, place);
  const restricted = regional || valueOf(event, "redact_device_info") === true;
  const detailed = !restricted || containerOf(event) !== "";
  const { height, width } = environment.screen;
  return {
    ...(detailed ? environment.hints : undefined),
    _geo: regional ? "1" : undefined,
    _rdi: restricted ? "1" : undefined,
    sr: detailed ? `${width}x${height}` : undefined,
    ul: environment.language,
  };
};

const describeFacts = (
  known: ReadonlySet<number>,
  event: TagEvent,
  visit: Visit,
  signals: ReturnType<typeof signalsOf>
) => {
  const automatic = event.origin === "automatic";
  const conditions: [boolean, number][] = [
    [automatic, facts.automatic],
    [automatic && event.name.startsWith("form_"), facts.form],
    [event.origin === "created", facts.created],
    [visit.cookie === "GS1", facts.previousCookie],
    [visit.cookie === "GS2", facts.sessionCookie],
    [signals.active, facts.signals],
    [signals.enabled, facts.signalsEnabled],
  ];
  const numbers = new Set([
    ...known,
    ...conditions.flatMap(([holds, number]) => (holds ? number : [])),
  ]);
  return numbers.size > 0 ? encodeFlags(numbers) : undefined;
};

const flag = (value: boolean) => (value ? "1" : undefined);

export interface RequestState {
  event: TagEvent;
  /** Facts that earlier steps have found. */
  known: Set<number>;
  /** An advertisement led to this page. */
  landing: boolean;
  /** A linked domain passed the visitor to this page. */
  linked: boolean;
  settings: PropertySettings;
  visit: Visit;
}

/** What the visitor allows now. */
export const choiceFields = (context: Context, event: TagEvent): Query => ({
  ...consentFields(context, event),
  // Advertising requests carry the restriction in a field of its own.
  ...(valueOf(event, "restricted_data_processing") === true && { npa: "1" }),
});

/** Fields that describe the visitor, the browser and consent. */
export const requestFields = (context: Context, state: RequestState): Query => {
  const { event, known, landing, linked, settings, visit } = state;
  const signals = signalsOf(context, settings, event);
  const container = containerOf(event);
  const traffic = trafficOf(event, settings.internalTraffic);
  const excluded =
    valueOf(event, "ignore_referrer") === undefined &&
    excludesReferrer(event, linked, settings);
  if (traffic) {
    known.add(facts.internal);
  }
  if (excluded) {
    known.add(facts.excludedReferrer);
  }
  const { granted = false } = event;
  const custom = container || transportOf(event);
  const passes =
    valueOf(event, "url_passthrough") === true &&
    !context.consent.allowed("analytics_storage");
  const restriction = valueOf(event, "restricted_data_processing");
  const enhanced = settings.stitchVisitors === true || container !== "";
  return {
    _p: `${context.environment.startedAt}`,
    gtm: releaseOf(
      settings.property.startsWith("MC-") ? "ve" : "je",
      context,
      settings.containerId,
      event.origin === "config",
      event
    ),
    tid: settings.property,
    v: "2",
    ...choiceFields(context, event),
    ...deviceFields(context, settings, event),
    _eu: describeFacts(known, event, visit, signals),
    _fplc: custom && cookieValues("FPLC").length === 0 ? "0" : undefined,
    ae: event.origin === "automatic" ? "a" : undefined,
    cid: visit.visitorId,
    ecid: enhanced ? visit.session.enhancedId : undefined,
    frm: `${context.environment.frame}`,
    gaf: signals.active ? "2" : undefined,
    gcu: flag(granted),
    gcut: granted ? "3" : undefined,
    gdid: developerIds(event),
    gtm_up: flag(passes),
    ir: flag(excluded),
    lps: flag(landing),
    ngs: flag(!signals.permitted),
    rcb: context.environment.lane,
    tt: traffic,
    ...(container &&
      serverFields(context, {
        automatic: event.origin === "automatic",
        granted,
        matches: settings.userData !== undefined,
        redacts: valueOf(event, "ads_data_redaction") === true,
        region: settings.collectionRegion,
        restricted: isFlag(restriction) ? restriction : undefined,
        signals: signals.permitted,
        url: container,
      })),
  };
};

/** The collection address for an event. */
export const endpointOf = (
  { consent }: Pick<Context, "consent">,
  { collectionRegion: region, property }: PropertySettings,
  event: TagEvent,
  signals: boolean
) => {
  if (property.startsWith("MC-")) {
    return "https://www.merchant-center-analytics.goog/mc/collect";
  }
  const custom = containerOf(event) || transportOf(event);
  if (custom) {
    return `${custom}/g/collect`;
  }
  return signals &&
    consent.allowed("ad_storage", "ad_user_data", "analytics_storage")
    ? `https://${region ? `${region}.` : ""}analytics.google.com/g/collect`
    : `https://${region ?? "www"}.google-analytics.com/g/collect`;
};
