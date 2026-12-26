import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Hub } from "./hub.js";

/** Events of content. Other events of the client stay between it and the page. */
const forwarded = [
  "appcues_custom",
  "checklist_completed",
  "checklist_dismissed",
  "checklist_item_completed",
  "checklist_item_started",
  "checklist_shown",
  "checklist_skipped",
  "experiment_entered",
  "flow_aborted",
  "flow_completed",
  "flow_skipped",
  "flow_started",
  "form_field_submitted",
  "form_submitted",
  "nps_ask_me_later_selected_at",
  "nps_clicked_update_nps_score",
  "nps_feedback",
  "nps_score",
  "nps_survey_started",
  "step_aborted",
  "step_completed",
  "step_interacted",
  "step_skipped",
  "step_started",
  "v2:button_pin_seen",
  "v2:experience_completed",
  "v2:experience_dismissed",
  "v2:experience_snoozed",
  "v2:experience_started",
  "v2:icon_seen",
  "v2:step_completed",
  "v2:step_interaction",
  "v2:step_seen",
];
export const clickSource = "appcues/click-to-track";

type Track = (name: string, details?: Fields, options?: Value) => void;
type Push = (...items: Value[]) => void;
interface Tracker {
  get: (name: string) => string;
}
interface AnalyticsQueue {
  (...values: Value[]): void;
  (ready: (tracker?: Tracker) => void): void;
  getAll?: () => Tracker[];
}
/** The globals of the analytics tools that a page may have. */
interface Tools {
  _cio?: { track: Track };
  _gaq?: { push: Push };
  _kmq?: { push: Push };
  _learnq?: { push: Push };
  _veroq?: { push: Push };
  amplitude?: { logEvent: Track };
  analytics?: { track: Track };
  braze?: { logCustomEvent: Track };
  calq?: { action: { track: Track } };
  dataLayer?: { push: Push };
  FS?: { event: Track };
  GoogleAnalyticsObject?: string;
  gtag?: (command: string, name: string, details: Fields) => void;
  heap?: { addUserProperties: (user: Fields) => void; track: Track };
  hj?: (command: string, name: string) => void;
  Intercom?: (command: string, name: string, details: Fields) => void;
  ll?: (command: string, name: string, details: Fields) => void;
  LogRocket?: { track: Track };
  mixpanel?: { track: Track };
  rudderanalytics?: { track: Track };
  td?: { trackEvent: Track };
  woopra?: { track: Track };
}
interface Forwarded {
  /** The event with the properties of the visitor. */
  details: Fields;
  id: string;
  name: string;
  trackerName: string;
  userId: Value;
}
type Forward = (tools: Tools, event: Forwarded) => void;

const otherwise = { integrations: { Appcues: false } };
const forHeap = (name: string, details: Fields): Fields => {
  if (name !== "Form Field Submitted (Appcues)") {
    return details;
  }
  const { interaction, user: _user, ...rest } = details;
  const { category, destination, fieldId, formId, label, value } =
    fieldsOf(interaction);
  return { ...rest, category, destination, fieldId, formId, label, value };
};
/** FullStory does not accept names that start with an underscore. */
const forFullStory = (details: Fields): Fields =>
  details.user
    ? {
        ...details,
        user: Object.fromEntries(
          Object.entries(fieldsOf(details.user)).map(([key, value]) => [
            key.replace(/^_/u, ""),
            value,
          ])
        ),
      }
    : details;
const isPlain = (value: Value): boolean =>
  Array.isArray(value)
    ? value.every((item) => isPlain(item) && !Array.isArray(item))
    : value !== undefined && value !== null && Object(value) !== value;
const plainOnly = (values: Fields, prefix = ""): Fields =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => isPlain(value))
      .map(([key, value]) => [`${prefix}${key}`, value])
  );

const forAnalytics: Forward = (tools, { details, id, name, trackerName }) => {
  const label = details.flowId || details.checklistId || details.name;
  if (!label) {
    return;
  }
  // Google's loader puts the name of its function in this global.
  const queue: AnalyticsQueue | undefined = Object.getOwnPropertyDescriptor(
    window,
    tools.GoogleAnalyticsObject ?? ""
  )?.value;
  if (isCallable(queue)) {
    const send = (command: string) =>
      queue(command, "event", "appcues", id, label, { nonInteraction: true });
    queue((tracker) => {
      if (trackerName) {
        send(`${trackerName}.send`);
      } else if (tracker) {
        send("send");
      } else {
        const names = new Map(
          (queue.getAll?.() ?? []).map((item) => [
            item.get("trackingId"),
            item.get("name"),
          ])
        );
        for (const own of names.values()) {
          send(`${own}.send`);
        }
      }
    });
  } else if (tools._gaq) {
    tools._gaq.push(["_trackEvent", "appcues", id, label, undefined, true]);
  } else if (details.checklistName) {
    tools.gtag?.("event", name, {
      appcues_checklist_id: details.checklistId,
      appcues_checklist_name: details.checklistName,
      appcues_event_id: id,
    });
  } else {
    tools.gtag?.("event", name, {
      appcues_event_id: id,
      appcues_flow_id: label,
      appcues_flow_name: details.flowName,
    });
  }
};

/** How each tool takes an event, by the end of the method that starts it. */
const integrations = {
  Amplitude: (tools, { details, name }) =>
    tools.amplitude?.logEvent(name, details),
  Braze: (tools, { details, name }) =>
    tools.braze?.logCustomEvent(name, details),
  CIO: (tools, { details, name }) => tools._cio?.track(name, details),
  Calq: (tools, { details, name }) => tools.calq?.action.track(name, details),
  FullStory: (tools, { details, name }) =>
    tools.FS?.event(name, forFullStory(details)),
  GA: forAnalytics,
  GTM: (tools, { details, id, name }) =>
    tools.dataLayer?.push({
      appcues_event_id: id,
      appcues_flow_id: details.flowId,
      appcues_flow_name: details.flowName,
      event: name,
    }),
  Heap: (tools, { details, name, userId }) => {
    tools.heap?.addUserProperties({ appcuesUserID: userId });
    tools.heap?.track(name, forHeap(name, details), "appcues");
  },
  Hotjar: (tools, { name }) => tools.hj?.("event", name),
  Intercom: (tools, { details, name }) =>
    tools.Intercom?.("trackEvent", name, details),
  KM: (tools, { details, name }) => tools._kmq?.push(["record", name, details]),
  Klaviyo: (tools, { details, name }) =>
    tools._learnq?.push(["track", name, details]),
  Ll: (tools, { details, name }) => tools.ll?.("tagEvent", name, details),
  LogRocket: (tools, { details: { user, ...details }, name }) =>
    tools.LogRocket?.track(name, {
      ...plainOnly(details),
      ...plainOnly(fieldsOf(user), "user."),
    }),
  Mixpanel: (tools, { details, name }) => tools.mixpanel?.track(name, details),
  Rudderstack: (
    tools,
    { details: { id: _id, timestamp: _timestamp, ...details }, name }
  ) => tools.rudderanalytics?.track(name, details, otherwise),
  Segment: (tools, { details, name }) =>
    tools.analytics?.track(name, details, otherwise),
  TD: (tools, { details, name }) => tools.td?.trackEvent(name, details),
  Vero: (tools, { details, name }) =>
    tools._veroq?.push(["track", name, details]),
  Woopra: (tools, { details, name }) => tools.woopra?.track(name, details),
} satisfies Record<string, Forward>;
export type IntegrationName = keyof typeof integrations;

/** Names in the account data, and the methods they stand for. */
const names = new Map<string, IntegrationName>(
  Object.entries({
    amplitude: "Amplitude",
    braze: "Braze",
    calq: "Calq",
    customerio: "CIO",
    fullstory: "FullStory",
    ga: "GA",
    gtm: "GTM",
    heap: "Heap",
    hotjar: "Hotjar",
    intercom: "Intercom",
    kissmetrics: "KM",
    klaviyo: "Klaviyo",
    localytics: "Ll",
    logrocket: "LogRocket",
    mixpanel: "Mixpanel",
    rudderstack: "Rudderstack",
    segment: "Segment",
    treasuredata: "TD",
    vero: "Vero",
    woopra: "Woopra",
  } satisfies Record<string, IntegrationName>)
);

/** A listener that passes the events of content on to one tool of the page. */
export const forwardTo =
  (integration: IntegrationName, current: () => Hub | undefined) =>
  (eventId: string | undefined, event: Fields) => {
    const hub = current();
    const isButton = Boolean(fieldsOf(event.attributes)._builderButtonEvent);
    const isKnown =
      isButton ||
      event.source === clickSource ||
      forwarded.some((prefix) => String(event.id).startsWith(prefix));
    const id = isButton ? String(event.name) : eventId;
    if (!hub || !isKnown || !id) {
      return;
    }
    const { gaTracker } = hub.site.page();
    integrations[integration](
      // SAFETY: Every tool is optional and only used where the page has it.
      window as Tools,
      {
        details: { ...event, user: hub.state.user },
        id,
        name: `${String(event.name)} (Appcues)`,
        trackerName: String(
          gaTracker ?? hub.site.bundle.integrations?.ga?.trackerName ?? ""
        ),
        userId: hub.state.user.userId,
      }
    );
  };

/** Start what the account has turned on. */
export const startIntegrations = (hub: Hub) => {
  for (const [key, value] of Object.entries(
    hub.site.bundle.integrations ?? {}
  )) {
    const name = names.get(key);
    if (name && isPresent(value) && value.isEnabled) {
      hub.addListener(
        "all",
        forwardTo(name, () => hub)
      );
    }
  }
};

/** `initMixpanel()` and the others: start a tool from the page. */
export const integrationMethods = (
  start: (integration: IntegrationName) => void
) => ({
  initAmplitude: () => start("Amplitude"),
  initBraze: () => start("Braze"),
  initCIO: () => start("CIO"),
  initCalq: () => start("Calq"),
  initFullStory: () => start("FullStory"),
  initGA: () => start("GA"),
  initGTM: () => start("GTM"),
  initHeap: () => start("Heap"),
  initHotjar: () => start("Hotjar"),
  initIntercom: () => start("Intercom"),
  initKM: () => start("KM"),
  initKlaviyo: () => start("Klaviyo"),
  initLl: () => start("Ll"),
  initLogRocket: () => start("LogRocket"),
  initMixpanel: () => start("Mixpanel"),
  initRudderstack: () => start("Rudderstack"),
  initSegment: () => start("Segment"),
  initTD: () => start("TD"),
  initVero: () => start("Vero"),
  initWoopra: () => start("Woopra"),
});
