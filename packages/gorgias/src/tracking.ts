import type { Fields } from "@ownside/core/values";
import { compact, fieldsOf } from "@ownside/core/values";

import type { Settings } from "./app.js";
import { version } from "./config.js";
import type { Account } from "./config.js";
import type { Events } from "./events.js";
import { isMobile } from "./features.js";
import type { Features } from "./features.js";
import { trackAddress } from "./short-link.js";
import { keys } from "./storage.js";
import type { Storage } from "./storage.js";

const emailSteps = new Set([
  "chat-email-captured",
  "chat-email-capture-triggered",
]);
/** Steps that report to the page through `event:sent`, for every account. */
const always = new Set([...emailSteps, "docked-chat-displayed"]);
/** Steps that only the redesigned chat of an account reports. */
const redesigned = new Set([
  "ai-agent-message-seen",
  "ai-agent-timestamp-clicked",
  "flows-clicked",
  "header-orders-clicked",
  "header-product-cart-clicked",
  "human-agent-message-seen",
  "message-sent-by-shopper",
  "session-start",
  "smart-follow-ups-clicked",
  "smart-follow-ups-impression",
  "smart-follow-ups-seen",
]);
const productStep = /^(?:ai-agent|campaign|conversation)-product-/u;
const isRedesigned = (event: string) =>
  redesigned.has(event) || productStep.test(event);
/** Steps that say in which form of the chat they happened. */
const hasLayout = (event: string, { origin }: Fields) =>
  origin !== "campaign" &&
  !event.startsWith("campaign-product-") &&
  (always.has(event) ||
    isRedesigned(event) ||
    event === "chat-product-clicked" ||
    event === "chat-product-add-to-cart");
/** Steps that a repetition with the same name leaves out. */
const single = new Set([
  "campaign-clicked",
  "campaign-triggers-met",
  "chat-product-add-to-cart",
  "discount-code-sent",
  "smart-follow-ups-impression",
]);

/** Steps that name the visitor for stores with Gorgias Convert. */
const named =
  /^(?:campaign-(?:clicked|displayed|link-clicked|triggers-met)$|chat-product-|com\.gorgias\.convert\.|discount-code-sent$)/u;

interface Options {
  account: Account;
  bundleUrl: string | undefined;
  conversation: () => string;
  events: Events;
  features: Features;
  guest: () => string;
  /** The form of the chat that is on the page now. */
  layout: () => "docked" | "regular" | undefined;
  settings: Settings;
  storage: Storage;
}

/** Tell the page what the visitor did. Nothing here reaches a server. */
export const createTracking = (options: Options) => {
  const { account, conversation, events, features, storage } = options;
  const layoutOf = (event: string, details: Fields): Fields => {
    const metadata = fieldsOf(details.metadata);
    const given = metadata.chat_layout;
    const layout =
      given === "docked" || given === "regular" ? given : options.layout();
    return {
      ...(isRedesigned(event) && { chat_version: "redesign", metadata }),
      ...(hasLayout(event, details) &&
        layout && { metadata: { ...metadata, chat_layout: layout } }),
    };
  };
  const visitorOf = (event: string, { product }: Fields): Fields =>
    named.test(event)
      ? {
          ...(trackAddress(fieldsOf(product).tracking_url) !== undefined && {
            shortUrlClick: true,
          }),
          ...(features.convert() && {
            customer_id: storage.get(keys.customerId) || undefined,
            guest_id: options.guest(),
          }),
        }
      : {};
  const allows = (event: string) =>
    options.settings.tracking &&
    features.measures() &&
    (always.has(event) || features.sales()) &&
    (!isRedesigned(event) || account.flag("client-redesign-tracking-events"));
  return (event: string, details: Fields = {}) => {
    if (!allows(event)) {
      return;
    }
    if (single.has(event)) {
      const summary = JSON.stringify({ event });
      if (storage.get(keys.lastTracked) === summary) {
        return;
      }
      storage.set(keys.lastTracked, summary);
    }
    events.emit(
      "event:sent",
      compact({
        account_id: account.accountId,
        bundleUrl: options.bundleUrl,
        bundle_version: version,
        conversation_id: conversation() || undefined,
        deviceType: isMobile() ? "mobile" : "desktop",
        event,
        hostname: window.location.hostname,
        pathname: window.location.pathname,
        ...details,
        ...visitorOf(event, details),
        ...layoutOf(event, details),
      })
    );
  };
};
export type Track = ReturnType<typeof createTracking>;
