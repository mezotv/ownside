import type { Analytics } from "./analytics.js";
import type { AppConfig, ZendeskConfig } from "./config.js";
import type { Events } from "./events.js";
import type { Identity } from "./identity.js";
import type { ZendeskLabels } from "./labels.js";
import type { ZendeskOptions } from "./options.js";
import type { Message } from "./records.js";
import type { Recovery, Rest } from "./rest.js";
import type { State } from "./state.js";
import type { Store } from "./store.js";

/** What every part of a running messenger shares. */
export interface Core {
  analytics: Analytics;
  app: () => AppConfig;
  /** Report what changed to the page and draw it. */
  changed: () => void;
  config: ZendeskConfig;
  events: Events;
  identity: Identity;
  labels: ZendeskLabels;
  locale: () => string;
  /** Tell the page developer about a wrong value. */
  note: (message: string) => void;
  options: ZendeskOptions;
  /** How a refused visitor signs in again. */
  recovery: () => Recovery;
  rest: Rest;
  signal: AbortSignal;
  state: State;
  store: Store;
  /** Ends with the current visitor. A logout starts a new one. */
  visit: () => AbortSignal;
  hooks: Hooks;
}

export interface Hooks {
  /** May replace the metadata of a message before it is sent. */
  beforeSend?: (message: Message, conversationId: string) => Message;
  /** May rename the author or hide a message. Null hides it. */
  beforeDisplay?: (message: Message) => Message | null;
}
