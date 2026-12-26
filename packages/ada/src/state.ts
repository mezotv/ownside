import type { Value } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { Account, ServiceSettings } from "./account.js";
import type { LabelKey, english } from "./english.js";
import type { Publish } from "./events.js";
import type { Labels } from "./labels.js";
import type { Agent, Message } from "./messages.js";
import type { AdaOptions, MetaFields } from "./options.js";
import type { Session } from "./session.js";
import type { ConnectionState } from "./socket.js";
import type { SurveySettings } from "./survey.js";
import type { Transcript } from "./transcript.js";
import type { VoiceCaption, VoiceNote, VoiceState } from "./voice-state.js";
import type { Wire } from "./wire.js";

export type { LabelKey } from "./english.js";
export type English = typeof english;

export interface Notice {
  key: LabelKey;
  values?: Record<string, number | string> | undefined;
}
/** A question whose answer the service checks before the bot goes on. */
export interface Capture {
  cancelId?: string | undefined;
  cancelLabel?: string | undefined;
  dataId: string;
  error?: string | undefined;
  optional: boolean;
  placeholder?: string | undefined;
  validation?: string | undefined;
}
export interface ListQuestion {
  cancelId?: string | undefined;
  exitLabel?: string | undefined;
  /** Answers name positions instead of texts. */
  indexed: boolean;
  optional: boolean;
}
export interface Attachment {
  failed?: Notice | undefined;
  file: File;
  id: string;
  key?: string | undefined;
  mimeType?: string | undefined;
  name: string;
  preview?: string | undefined;
  url?: string | undefined;
}
export interface UploadFailure {
  message: Notice;
  retry?: (() => void) | undefined;
}
export type SurveyTarget = "agent" | "bot";
export interface OpenSurvey {
  conversation?: string | undefined;
  /** The service did not accept the answers. */
  failed?: boolean | undefined;
  stage: "form" | "rating" | "thanks";
  target: SurveyTarget;
  /** The survey as the service calls it. */
  type: string;
}

/** Everything the interface shows. Only the engine changes it. */
export interface ChatState {
  /** The session is being created. */
  activating: boolean;
  agents: Agent[];
  /** The message that screen readers heard about last. */
  announced?: string | undefined;
  /** The last text for screen readers. */
  announcement: string;
  /** Chosen labels by the key of the question. */
  answers: Map<string, readonly string[]>;
  attachmentError?: (Notice & { file?: string | undefined }) | undefined;
  /** Tells screen readers what happened to a file. */
  attachmentNotice?: Notice | undefined;
  attachments: Attachment[];
  /** The visitor looks through the files of the message. */
  attachmentsShown: boolean;
  capture?: Capture | undefined;
  captureInvalid: boolean;
  connection: ConnectionState;
  conversation?: string | undefined;
  /** Marks the launcher when messages arrived on another page. */
  dot: boolean;
  ended: boolean;
  ending: boolean;
  engaged: boolean;
  error?: Notice | undefined;
  /** The bot reports that it is working on an answer. */
  generating: boolean;
  /** What is wrong with the connection to an agent who works in another service. */
  link?: "failed" | "lost" | "reconnecting" | undefined;
  list?: ListQuestion | undefined;
  live: boolean;
  /** Tells the visitor to sign in before the chat goes on. */
  login?: string | undefined;
  /** The chat with an agent could not end without a network. */
  endBlocked: boolean;
  /** Messages from before are being read. */
  loadingOlder: boolean;
  /** There are messages from before the ones shown. */
  older: boolean;
  /** The network is gone. */
  offline: boolean;
  opened: boolean;
  outage: "down" | "none" | "slow";
  pending: boolean;
  platform?: string | undefined;
  queue?: { amount: number; unit: "people" | "time" } | undefined;
  queueCancel: "busy" | "failed" | "hidden" | "ready";
  /** The transfer that the visitor can start again. */
  retry?: string | undefined;
  reviews: Map<string, 0 | 1>;
  /** Chosen but unfinished ratings inside the conversation by message key. */
  scores: Map<string, number>;
  secret: boolean;
  sending: boolean;
  sound: boolean;
  survey?: OpenSurvey | undefined;
  /** A finished survey leaves its thanks for screen readers. */
  thanked?: "THANKS!" | "THANKS_FOR_FEEDBACK." | undefined;
  toast?: Notice | undefined;
  typing: Set<string>;
  /** The chat could not start. */
  unavailable: boolean;
  /** The connection to the agent failed for good. */
  unreachable: boolean;
  unread: number;
  uploadFailure?: UploadFailure | undefined;
  uploading: boolean;
  /** A voice call replaces the message field. */
  voice?: VoiceState | undefined;
  /** Where calls started and ended. */
  voiceNotes: VoiceNote[];
  /** The last call when it ended because of the time. */
  voiceOver?: VoiceNote | undefined;
  /** What the visitor said in the last call without an effect. */
  voiceUnsent: readonly VoiceCaption[];
}

export const createState = (): ChatState => ({
  activating: false,
  agents: [],
  announcement: "",
  answers: new Map(),
  attachments: [],
  attachmentsShown: false,
  captureInvalid: false,
  connection: "disconnected",
  dot: false,
  endBlocked: false,
  ended: false,
  ending: false,
  engaged: false,
  generating: false,
  live: false,
  loadingOlder: false,
  offline: false,
  older: false,
  opened: false,
  outage: "none",
  pending: false,
  queueCancel: "hidden",
  reviews: new Map(),
  scores: new Map(),
  secret: false,
  sending: false,
  sound: true,
  typing: new Set(),
  unavailable: false,
  unreachable: false,
  unread: 0,
  uploading: false,
  voiceNotes: [],
  voiceUnsent: [],
});

/** Forget the conversation. What belongs to the drawer stays. */
export const clearConversation = (state: ChatState) => {
  const { connection, offline, opened, sound } = state;
  for (const key of Object.keys(state)) {
    Reflect.deleteProperty(state, key);
  }
  Object.assign(state, createState(), { connection, offline, opened, sound });
};

/** What the parts of the engine share. */
export interface Context {
  account: Account;
  /** Tell the interface that something changed. */
  changed: () => void;
  fields: { plain: MetaFields; sensitive: MetaFields };
  labels: Labels;
  options: AdaOptions;
  /** The page as the page itself reports it. */
  page: { url: string };
  publish: Publish;
  scope: Scope;
  service: ServiceSettings;
  session: Session;
  state: ChatState;
  surveys: {
    agent?: SurveySettings | undefined;
    bot?: SurveySettings | undefined;
  };
  /** Stays the same for the messages of one conversation. */
  thread: {
    id: string;
    /** The ended conversation that the visitor left. Late messages of it stay out. */
    left?: string | undefined;
  };
  transcript: Transcript;
  wire: Wire;
}

export const zendeskMessaging = "zaw_liveagent";
const limits = { bot: 500, long: 10_240, zendesk: 4096 };

/** The longest text that a visitor can send at the moment. */
export const limitOf = ({ capture, live, platform }: ChatState) => {
  if (live && platform === zendeskMessaging) {
    return limits.zendesk;
  }
  return live || capture ? limits.long : limits.bot;
};
/** The limit that the text field shows. */
export const shownLimit = ({ capture, live }: ChatState) =>
  live || capture ? limits.long : limits.bot;

export const hasDraft = ({ attachments }: ChatState) => attachments.length > 0;

/** Anything the visitor says later takes the place of an answer. */
export const isAnswered = (
  { state, transcript }: Pick<Context, "state" | "transcript">,
  message: Message
) =>
  state.answers.has(message.key) ||
  transcript.all
    .slice(transcript.all.indexOf(message) + 1)
    .some(
      ({ content, conversation, sender, status }) =>
        sender === "user" &&
        content.type !== "presence" &&
        status !== "failed" &&
        (conversation ?? state.conversation) ===
          (message.conversation ?? state.conversation)
    );

/** The bot can insist on one of its suggestions. */
export const needsReply = ({ state, transcript }: Context) => {
  const last = transcript.all.at(-1);
  return (
    last?.content.type === "quick_replies" &&
    last.content.forced &&
    !state.answers.has(last.key)
  );
};

export const senderName = (context: Context, agent?: Agent) => {
  const { account, labels, options } = context;
  const names = options.branding?.aiAgentName;
  return (
    agent?.name ??
    names?.[labels.language] ??
    account.look.name[labels.language] ??
    names?.[account.language] ??
    account.look.name[account.language] ??
    account.look.name.en ??
    account.handle
  );
};

export const activeAgent = ({ agents }: ChatState) => agents.at(-1);

export const publishConversation = (
  { publish, state }: Context,
  key: string,
  extra: Record<string, Value> = {}
) => publish(key, { conversation_id: state.conversation ?? "", ...extra });
