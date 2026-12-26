import type { Fields, Value } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";

import type { Tracker } from "../tracker.js";
import type { Account } from "./account.js";
import type { HubEvents } from "./bus.js";
import type { Conversation } from "./chat/conversation.js";
import type { HubClient } from "./client.js";
import type { Guide } from "./concierge/guide.js";
import type { FavoriteList } from "./favorites.js";
import type { Loyalty } from "./loyalty.js";
import type { Source } from "./queries.js";
import type { HubReporter } from "./reporter.js";
import type { HubSession } from "./session.js";
import type { HubSettings } from "./settings.js";
import type { Shop } from "./shops/shop.js";
import type { SmsConsent } from "./sms.js";
import type { HubStore } from "./store.js";
import type { Say } from "./texts.js";

export interface ToastOptions {
  action?: { onClick: () => void; text: string } | undefined;
  icon?: "bad" | "good";
}

/** Everything that a page of the hub can use. */
export interface Hub {
  readonly account: Account;
  readonly chat: Conversation;
  readonly client: HubClient;
  readonly events: HubEvents;
  readonly favorites: FavoriteList;
  readonly guide: Guide;
  readonly locale: string;
  readonly loyalty: Loyalty;
  /** The page that the hub shows or last showed. */
  readonly path: string;
  readonly reporter: HubReporter;
  readonly say: Say;
  readonly session: HubSession;
  readonly settings: HubSettings;
  readonly shop: Shop;
  /** Runs until consent ends. */
  readonly signal: AbortSignal;
  readonly sms: SmsConsent;
  readonly store: HubStore;
  readonly tracker: Tracker;
  back: () => void;
  close: () => void;
  /** Go to a page that leads back to this one when it is done. */
  detour: (path: string, data?: Fields, isForced?: boolean) => void;
  formatDate: (value: Value, options?: Intl.DateTimeFormatOptions) => string;
  formatMoney: (amount: Value, currency: Value) => string;
  go: (path: string, data?: Fields) => void;
  /** Show another page in place of this one. */
  replace: (path: string, data?: Fields) => void;
  /** Leave a detour. */
  resume: (data: Fields) => void;
  /** Log in with the session of the store. The tag tells why. */
  signInAtStore: (tag: string) => Promise<void>;
  toast: (text: string, options?: ToastOptions) => void;
}

/** One showing of a page. */
export interface PageContext {
  readonly data: Fields;
  readonly hub: Hub;
  /** The variable parts of the path. */
  readonly parts: string[];
  readonly path: string;
  /** Ends when the page goes away. */
  readonly signal: AbortSignal;
  /**
   * A part of the page that is drawn again when its data changes. The signal ends with
   * the drawing.
   */
  live: (
    queries: Source[],
    draw: (signal: AbortSignal) => Child[]
  ) => HTMLElement;
  /** Name the page in the header. */
  setTitle: (title: string) => void;
}
