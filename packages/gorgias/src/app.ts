import type { Fields, Value } from "@ownside/core/values";
import type { Chat, ChatMessage, MessageAction } from "@ownside/widget/chat";

import type { Assistant } from "./assistant.js";
import type { Availability } from "./availability.js";
import type { Account, Position } from "./config.js";
import type { StoredMessage } from "./content.js";
import type { Conversation } from "./conversation.js";
import type { Events } from "./events.js";
import type { Features } from "./features.js";
import type { Http } from "./http.js";
import type { Identity } from "./identity.js";
import type { Metadata } from "./metadata.js";
import type { GorgiasOptions } from "./options.js";
import type { Portal } from "./portal.js";
import type { Products } from "./products.js";
import type { Sight } from "./seen.js";
import type { Session } from "./session.js";
import type { SignedIn, SignInMode } from "./sign-in.js";
import type { Storage } from "./storage.js";
import type { Texts } from "./texts.js";
import type { Track } from "./tracking.js";

export const paths = {
  article: "/article-recommendation",
  cancel: "/self-service-portal/cancel",
  chat: "/chat",
  email: "/require-email-capture",
  flow: "/flow",
  home: "/self-service-portal/home",
  offline: "/offline-capture",
  orders: "/self-service-portal/orders",
  report: "/self-service-portal/report",
  reported: "/reported-issue",
  returns: "/self-service-portal/return",
} as const;

/** One page of the open chat. The app renders its heading and routes input to it. */
export interface View {
  title: string;
  /** The start page and conversations have a layout of their own, without a visible title. */
  look?: "conversation" | "home" | undefined;
  /** Text of the empty input. A page without one has no input. */
  placeholder?: string | undefined;
  attachments?: boolean;
  onAction?: (message: ChatMessage, action: MessageAction) => void;
  onAttachments?: (attachments: Fields[]) => void;
  onField?: (message: ChatMessage, value: string) => void;
  onText?: (text: string) => void;
  /** The visitor writes to someone who can see it. */
  onTyping?: () => void;
  /** Leave to another page inside this view. Return false to go back a page. */
  onBack?: () => boolean;
  /** Draw again after new messages, texts or opening hours. */
  refresh?: () => void;
}
/** Build a page. Its signal aborts when the visitor leaves the page. */
export type OpenView = (app: App, state: Fields, signal: AbortSignal) => View;

/** Everything that the pages of one running chat share. */
export interface App {
  account: Account;
  assistant: Assistant;
  availability: Availability;
  chat: Chat;
  conversation: Conversation;
  events: Events;
  features: Features;
  http: Http;
  identity: Identity;
  metadata: Metadata;
  options: GorgiasOptions;
  portal: Portal;
  products: Products;
  session: Session;
  settings: Settings;
  sight: Sight;
  signal: AbortSignal;
  storage: Storage;
  texts: Texts;
  track: Track;
  readonly email: string;
  /** Remember an address without telling the service. */
  setEmail: (email: string) => void;
  /** Remember an address and add it to the conversation. */
  reportEmail: (email: string) => void;
  /** Draw the offer and the form that a campaign brought into the conversation. */
  drawCampaignExtras: (message: StoredMessage) => HTMLElement | undefined;
  /** Tell others that the visitor sees the question, and where it stands. */
  emailAsked: (placement?: string) => void;
  emailTaken: (placement?: string) => void;
  /** The launcher is on the page, so campaigns may appear beside it. */
  readonly offered: boolean;
  /** The sheet of the docked chat leaves out older messages. */
  readonly showsLatest: boolean;
  /** The open window is the sheet of the docked chat. */
  readonly isSheet: boolean;
  readonly path: string;
  readonly state: Fields;
  go: (path: string, state?: Fields) => void;
  /** Open a page in place of the current one, so nothing leads back to it. */
  replace: (path: string, state?: Fields) => void;
  home: () => void;
  back: () => void;
  /** Draw the title, notices and input of the current page again. */
  refresh: () => void;
  /** Show a line above the page, for some time or until the visitor closes it. */
  notify: (text: string, lasting?: number) => void;
  /** Take away the line that `notify` showed. */
  unnotify: () => void;
  /** Send a guided exchange. The reply of the service opens the conversation. */
  handOver: (type: string, data: Fields, accepted?: () => void) => void;
  signIn: (mode: SignInMode) => Promise<SignedIn | undefined>;
  /** Show the orders, after a sign-in when the customer is not known. */
  openOrders: () => Promise<void>;
}

/** Switches that the page can change through the API. */
export interface Settings {
  attachments: boolean;
  cartButton: boolean;
  chatHeight: number;
  experiments: Map<string, Value>;
  /** The page took the whole chat away. */
  hidden: boolean;
  hideOnMobile: boolean;
  hideOutsideHours: boolean;
  /** The page chose this form of the chat on narrow screens. */
  layout?: "docked" | "regular";
  /** False opens links in place of the page. Without a choice they get a new tab. */
  linksInNewPage?: boolean;
  onCartButton?: ((url: string) => Promise<boolean> | boolean) | undefined;
  position: Position;
  privacyRequired: boolean;
  self: boolean;
  /** Permanent domain of the store that the page named. */
  shopDomain?: string | undefined;
  startButton: boolean;
  starters: boolean;
  tracking: boolean;
}
