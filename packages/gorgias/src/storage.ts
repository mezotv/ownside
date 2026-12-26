import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { SharedDetails } from "./shared-details.js";

export const prefix = "gorgias.";
export const privatePrefix = "gorgias.privacy-session.";

/** Names after the shared prefix. */
export const keys = {
  accessToken: "chat-access-token",
  activity: "shopify-chat-activity",
  askLater: "engagement-widget-ask-anything-next-display-time",
  assistantOutcome: "latest-ai-agent-outcome",
  assistantPhase: "ai-agent-execution-phase",
  assistantState: "ai-agent-state",
  campaignGroup: "campaign-ab-group",
  customerEmail: "customer-email",
  customerId: "customer-id",
  customerName: "customer-first-name",
  email: "email-captured",
  flowsToken: "flows-access-token",
  guest: "guest-id",
  journey: "user-journey-id",
  language: "language-loaded",
  lastActive: "chat-ws-last-connected",
  lastHuman: "last-human-agent-message-timestamp",
  lastMessage: "last-message-timestamp",
  lastPending: "chat-last-pending-message",
  lastPendingLive: "chat-last-pending-message-live-chat",
  lastReceived: "last-received-message-id",
  lastSeen: "chat-last-seen",
  lastTracked: "last-sent-tracking-event",
  opened: "chat-last-opened-date",
  ordersToken: "orders-access-token",
  portal: "ssp",
  privacy: "privacy-policy-acknowledged",
  revealed: "revealed-offers",
  seenCampaigns: "seen-campaigns-ids",
  shopSession: "shopify-session-token",
  startersCohort: "conversation-starters-cohort",
  startersLater: "engagement-widget-conversation-starters-next-display-time",
  startersSeen: "conversation-starters-dedup",
  startersTime: "conversation-starters-timeout-cohort",
  tabs: "tabs-opened",
  trackingLinks: "tracking-links",
  updated: "storage-updated-at",
  version: "version",
  visits: "visit-count",
  waitTime: "last-wait-time",
} as const;
/** Names in session storage. */
export const sessionKeys = {
  campaigns: "activeCampaigns",
  evaluation: "assistant-evaluation",
  id: "session-id",
  products: "product-context",
  searches: "dismissed-search-assist-queries",
  started: "started-visit",
} as const;

/**
 * Keep chat state in local storage. A visitor who declined preference cookies on a
 * Shopify store gets session storage with separate names instead. Work that was in
 * flight when the signal aborted can still read, but it writes nothing.
 */
export const createStorage = (
  signal: AbortSignal,
  isPrivate: () => boolean,
  shared?: SharedDetails
) => {
  const place = (
    name: string
  ): readonly ["localStorage" | "sessionStorage", string] =>
    isPrivate()
      ? ["sessionStorage", `${privatePrefix}${prefix}${name}`]
      : ["localStorage", `${prefix}${name}`];
  const get = (name: string) =>
    shared?.has(name) ? shared.get(name) : readStorage(...place(name));
  const set = (name: string, value: string | null) => {
    if (signal.aborted) {
      return;
    }
    if (shared?.has(name)) {
      shared.set(name, value);
      return;
    }
    writeStorage(...place(name), value);
    if (!isPrivate()) {
      writeStorage(...place(keys.updated), String(Date.now()));
    }
  };
  return {
    get,
    getValue: (name: string): Value => parseValue(get(name)),
    get isPrivate() {
      return isPrivate();
    },
    keep(name: string, value: string, lifetime: number) {
      set(name, JSON.stringify({ expiry: Date.now() + lifetime, value }));
    },
    /** Read a value that carries its own expiry time. */
    kept(name: string) {
      const stored = parseFields(get(name));
      return (numberOf(stored?.expiry) ?? 0) > Date.now()
        ? textOf(stored?.value)
        : undefined;
    },
    remove: (name: string) => set(name, null),
    session: {
      get: (name: string) => readStorage("sessionStorage", `${prefix}${name}`),
      set(name: string, value: string | null) {
        if (signal.aborted) {
          return;
        }
        writeStorage("sessionStorage", `${prefix}${name}`, value);
        writeStorage(
          "sessionStorage",
          `${prefix}${keys.updated}`,
          String(Date.now())
        );
      },
    },
    set,
    setValue(name: string, value: Value) {
      set(name, JSON.stringify(value ?? null));
    },
  };
};
export type Storage = ReturnType<typeof createStorage>;
