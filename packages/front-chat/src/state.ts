import type { Fields } from "@ownside/core/values";

import type { Message } from "./messages.js";
import { emptyProgress } from "./nodes.js";
import type { Choice, Progress } from "./nodes.js";
import type { Identity, Inset } from "./options.js";
import type { Settings } from "./settings.js";

/** What the window is for right now. */
export type Phase =
  | "assistant"
  | "chat"
  | "chatbot"
  | "ended"
  | "engage"
  | "shutdown"
  | "start";
/** Phases that show the messages of the current conversation. */
export type Page =
  | { name: "help" | "history" | "main" }
  | { id: string; name: "past" };

/** The bubble above the launcher. */
export interface Push {
  avatar?: string;
  body: string;
  choices?: readonly Choice[];
  id: string;
  name: string;
}
export interface PastConversation {
  id: string;
  inbound: boolean;
  sender: string;
  text: string;
  time: number;
  user: string;
}
export interface Toast {
  id: number;
  text: string;
}
/** Messages of a conversation, and where to continue loading older ones. */
export interface Thread {
  loaded: boolean;
  loading: boolean;
  messages: readonly Message[];
  older?: string;
}
export interface Assistant {
  answers: readonly Fields[];
  busy: boolean;
  done: boolean;
  name: string;
  ready: boolean;
  /** What the assistant uses to find its answer. */
  tool?: string;
}

export interface State {
  assistant: Assistant;
  /** The email address is known, so nothing asks for it. */
  captured: boolean;
  chatbot: Progress;
  conversation?: string;
  emailForm: boolean;
  emailPrompt: "ask" | "off" | "thanks";
  engage: Progress;
  expanded: boolean;
  flags: Fields;
  history: readonly PastConversation[];
  identity: Identity;
  inset: Inset;
  logo?: string;
  muted: boolean;
  online: boolean;
  open: boolean;
  page: Page;
  past: Thread;
  phase: Phase;
  privacyHidden: boolean;
  push?: Push;
  /** The first load finished, so that the launcher may appear. */
  ready: boolean;
  restarting: boolean;
  settings?: Settings;
  thread: Thread;
  toast?: Toast;
  token?: string;
  /** The account is typing, or a chatbot prepares an answer. */
  typing: boolean;
  unread: number;
  user?: string;
  verified: boolean;
}

export const emptyThread = (): Thread => ({
  loaded: false,
  loading: false,
  messages: [],
});
export const emptyAssistant = (): Assistant => ({
  answers: [],
  busy: false,
  done: false,
  name: "",
  ready: false,
});
export const noInset: Inset = { bottom: 0, left: 0, right: 0, top: 0 };

export const createState = (): State => ({
  assistant: emptyAssistant(),
  captured: false,
  chatbot: emptyProgress(),
  emailForm: false,
  emailPrompt: "off",
  engage: emptyProgress(),
  expanded: false,
  flags: {},
  history: [],
  identity: {},
  inset: noInset,
  muted: false,
  online: true,
  open: false,
  page: { name: "main" },
  past: emptyThread(),
  phase: "start",
  privacyHidden: false,
  ready: false,
  restarting: false,
  thread: emptyThread(),
  typing: false,
  unread: 0,
  verified: false,
});

export const refreshed = (state: State) =>
  state.flags["chat-widget-refresh"] === true;
/** The window is on screen. Hidden hours keep an open window away. */
export const isShown = (state: State) =>
  state.open &&
  state.ready &&
  state.online &&
  state.phase !== "shutdown" &&
  state.phase !== "start";
/** How the account calls itself in place of a teammate. */
export const senderName = (state: State, name: string) =>
  state.settings?.shows.names === false ? (state.settings.company ?? "") : name;
export const hidesBotName = ({ tree }: Progress) => {
  const settings = tree?.settings;
  return (
    settings instanceof Object &&
    "hideChatbotDisplayName" in settings &&
    settings.hideChatbotDisplayName === true
  );
};
export const botName = (state: State, label: string, progress: Progress) => {
  const company = state.settings?.company ?? "";
  return hidesBotName(progress) ? company : `${company} ${label}`.trim();
};
export const currentProgress = (state: State) =>
  state.phase === "engage" ? state.engage : state.chatbot;
