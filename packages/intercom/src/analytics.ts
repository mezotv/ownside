import { isCallable } from "@ownside/core/callable";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { idOf, partsOf } from "./data.js";
import type { Data } from "./data.js";

const category = "Intercom Messenger";
const universalId = /^(?:UA|YT|MO)-\d+-\d+$/iu;
const measurementId = /^G-[\dA-Z]{10}$/u;
const trackerName = "intercomMessenger";

interface Tracker {
  b?: { data?: { values?: Record<string, Value> } };
  get?: (name: string) => Value;
  send: (type: string, fields: Fields) => void;
}
type Command = (...args: (Fields | string)[]) => void;
type Universal = Command & { getAll?: () => Tracker[]; loaded?: boolean };
type AnalyticsPage = Window & {
  dataLayer?: Fields[];
  ga?: Universal;
  gtag?: Command;
};

export interface AnalyticsEvent {
  conversation?: string;
  /** Facts that become the label. Empty ones are left out. */
  facts?: Fields;
  name: string;
  /** Intercom sent something, instead of the visitor. */
  passive?: boolean;
}

const labelOf = (facts: Fields) => {
  const known = Object.entries(facts).filter(([, value]) => Boolean(value));
  return known.length
    ? known
        .map(([name, value], index) =>
          index ? `${name}: ${idOf(value)}` : `${name}: '${idOf(value)}'`
        )
        .join(", ")
    : null;
};
const parameters = (facts: Fields) =>
  Object.fromEntries(
    Object.entries(facts)
      .filter(([, value]) => Boolean(value))
      .map(([name, value]) => [name.toLowerCase().replaceAll(" ", "_"), value])
  );

const idIn = (tracker: Tracker) => {
  const values = tracker.b?.data?.values;
  return values ? values[":trackingId"] : tracker.get?.("trackingId");
};
/** The page's tracker with an ID, or its first one without an ID. */
const trackerOf = (universal: Universal | undefined, id?: string) => {
  if (!isCallable(universal) || !universal.getAll || !universal.loaded) {
    return;
  }
  const trackers = universal.getAll();
  if (!Array.isArray(trackers) || !trackers.length) {
    return;
  }
  if (!id) {
    return trackers[0];
  }
  const known = trackers.find((tracker) => idIn(tracker) === id);
  if (known) {
    return known;
  }
  universal("create", id, "auto", trackerName);
  return universal.getAll().find((tracker) => idIn(tracker) === id);
};

/** Facts about the message that a conversation started with. */
export const messageFacts = (conversation: Fields): Fields => {
  const bot = fieldsOf(conversation.analytics_metadata).custom_bot_id;
  const message = partsOf(conversation)[0]?.ruleset_id;
  return bot ? { "Custom Bot ID": bot } : { "Message ID": message };
};

/**
 * Tell the Google Analytics tag that the page already has what happens in the
 * messenger. Only workspaces with that integration ask for it.
 */
export const createAnalytics = (data: Data) => (event: AnalyticsEvent) => {
  if (data.features.google_analytics !== true) {
    return;
  }
  const page: AnalyticsPage = window;
  const { conversation, facts = {}, name, passive } = event;
  const id = textOf(
    fieldsOf(fieldsOf(data.ping.modules).messages).google_analytics_tracking_id
  );
  const label = labelOf(facts);
  const extra = passive ? { nonInteraction: true } : null;
  try {
    if (!id || universalId.test(id)) {
      // oxlint-disable-next-line sort-keys -- The tag receives the fields in this order.
      trackerOf(page.ga, id)?.send("event", {
        eventCategory: category,
        eventAction: name,
        eventLabel: label,
        ...extra,
      });
    }
    if (
      data.features.google_analytics_4_integration !== true ||
      (id && !measurementId.test(id))
    ) {
      return;
    }
    const fields = {
      eventCategory: category,
      eventLabel: label,
      ...parameters(facts),
      ...(conversation && { conversation_id: conversation }),
      ...extra,
      ...(id && { send_to: id }),
    };
    if (isCallable(page.gtag)) {
      page.gtag("event", name, fields);
    } else if (Array.isArray(page.dataLayer)) {
      page.dataLayer.push({ event: name, ...fields });
    }
  } catch (error) {
    globalThis.reportError?.(error);
  }
};

export type Analytics = ReturnType<typeof createAnalytics>;
