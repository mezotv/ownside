import { later } from "@ownside/core/client";
import { compact, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Realtime } from "./ably.js";
import type { Api } from "./api.js";
import type { Events } from "./events.js";
import { frontChatLabels } from "./labels.js";
import type { FrontChatLabels } from "./labels.js";
import type { Setup } from "./options.js";
import type { VisitorRecord } from "./record.js";
import type { Reports } from "./reports.js";
import type { Sound } from "./sound.js";
import { createState } from "./state.js";
import type { State } from "./state.js";
import type { TitleFlash } from "./title-flash.js";

/** What the widget remembers about the visitor between pages. */
export interface Activity {
  /** When a returning visitor first got the widget without its fade. */
  intro?: number;
  last?: number;
  transcript?: number;
  visits: number;
}
export interface ReadStatus {
  conversation?: string;
  time: number;
}

/** What all parts of the widget share. Functions read `state` again after a wait. */
export interface Context {
  activity: Activity;
  api: Api;
  /** Whether the messages are scrolled to the top, or too few to scroll. */
  atTop: () => boolean;
  chatId: string;
  events: Events;
  /** Ends when consent is withdrawn or the widget is removed. */
  lifetime: AbortSignal;
  loads: { at: number; busy: boolean };
  overrides: Partial<FrontChatLabels>;
  read: ReadStatus;
  realtime?: Realtime;
  record: VisitorRecord;
  render: () => void;
  reports: Reports;
  session: AbortController;
  setup: Setup;
  sound: Sound;
  state: State;
  /** Running delays by name. Starting one again replaces it. */
  timers: Map<string, () => void>;
  title: TitleFlash;
  /** When the visitor typed, and when the account last heard of it. */
  typed: { again: boolean; last: number; sent: number };
}

export const labelsOf = (context: Context): FrontChatLabels => ({
  ...frontChatLabels[context.state.settings?.locale ?? "en"],
  ...context.overrides,
});

/** Run a task after a delay, unless the same name starts again before. */
export const settleThen = (
  context: Context,
  name: string,
  delay: number,
  task: () => void
) => {
  context.timers.get(name)?.();
  context.timers.set(name, later(context.session.signal, delay, task));
};
export const cancelTask = (context: Context, name: string) => {
  context.timers.get(name)?.();
  context.timers.delete(name);
};

const activityPart = "lastActivity";
const readPart = "readStatus";
export const loadProgress = (context: Context) => {
  const { record } = context;
  const activity = record.progress(activityPart);
  const read = record.progress(readPart);
  const last = numberOf(activity.timestamp);
  const transcript = numberOf(activity.lastTranscriptTimestamp);
  const intro =
    numberOf(activity.lastIntroAnimationTimestamp) ??
    (record.get("user") ? Date.now() : undefined);
  const conversation = textOf(read.lastReadConversationId);
  context.activity = {
    ...(intro !== undefined && { intro }),
    ...(last !== undefined && { last }),
    ...(transcript !== undefined && { transcript }),
    visits: numberOf(activity.visitCount) ?? 0,
  };
  context.read = {
    ...(conversation && { conversation }),
    time: numberOf(read.lastReadMessageTimestamp) ?? 0,
  };
};
export const saveActivity = (context: Context, change: Partial<Activity>) => {
  context.activity = { ...context.activity, ...change };
  const { intro, last, transcript, visits } = context.activity;
  context.record.saveProgress(
    activityPart,
    compact({
      lastIntroAnimationTimestamp: intro,
      lastTranscriptTimestamp: transcript,
      timestamp: last,
      visitCount: visits,
    })
  );
};
/** What a change of the read state needs. */
export type Reader = Pick<Context, "read" | "record" | "state">;
export const saveRead = (
  context: Pick<Reader, "read" | "record">,
  read: ReadStatus
) => {
  context.read = read;
  context.record.saveProgress(
    readPart,
    compact({
      lastReadConversationId: read.conversation,
      lastReadMessageTimestamp: read.time,
    })
  );
};

/** The visitor needs no more notice about privacy, on this page or later. */
export const dismissPrivacy = ({ record, state }: Context) => {
  state.privacyHidden = true;
  record.set("privacy", "dismissed");
};

/** A part of a longer lifetime. It ends early when aborted, and always with the whole. */
export const partOf = (whole: AbortSignal) => {
  const part = new AbortController();
  if (whole.aborted) {
    part.abort();
  } else {
    whole.addEventListener("abort", () => part.abort(), {
      once: true,
      signal: part.signal,
    });
  }
  return part;
};
/** Whether work that began with this state may go on after a wait. */
export const isCurrent = (
  { lifetime, state }: Pick<Context, "lifetime" | "state">,
  began: State
) => !lifetime.aborted && state === began;

/** Leave the conversation. What the visitor did stays in storage. */
export const endSession = (context: Context) => {
  context.session.abort();
  context.session = partOf(context.lifetime);
  context.timers.clear();
  context.loads = { ...context.loads, busy: false };
  delete context.realtime;
  context.title.stop();
};
export const resetState = (context: Context) => {
  const { inset, open } = context.state;
  context.state = { ...createState(), inset, open };
};

/** Custom fields that the service accepts from every place that can hold them. */
const customFields = ({ state }: Context): Fields => {
  const { contact, customFields: own } = state.identity;
  const { customFields: nested } = contact ?? {};
  return {
    ...own,
    ...(nested instanceof Object &&
    !Array.isArray(nested) &&
    !(nested instanceof Date)
      ? nested
      : undefined),
  };
};
/** The visitor as every message names them. */
export const senderOf = (context: Context, email?: string): Fields => {
  const { identity, user } = context.state;
  const fields = customFields(context);
  return compact({
    contact: compact({
      ...identity.contact,
      customFields: fields,
      email: identity.contact?.email ?? identity.email,
      name: identity.contact?.name ?? identity.name,
    }),
    customFields: fields,
    email: email ?? identity.email,
    handle: user,
    name: identity.name,
    userHash: identity.userHash,
  });
};
/** The visitor as the chatbot sees them. */
export const contactOf = (context: Context): Fields => {
  const { identity, user } = context.state;
  return compact({
    customFields: customFields(context),
    email: identity.email,
    id: user,
    name: identity.name,
  });
};
