import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Settings } from "./app.js";
import type { Features } from "./features.js";
import type { Identity } from "./identity.js";
import { shopPage } from "./shop-page.js";

interface Source {
  availability: () => string;
  /** The campaign that the visitor answers. */
  campaigns: () => Fields;
  email: () => string;
  /** Where the visitor began this message. The first message takes it along. */
  entry: () => Fields;
  features: Features;
  /** Questions that the assistant offers now, when the account shows them. */
  followUps: () => readonly Fields[];
  /** Token of a visitor who signed in for the assistant. */
  idToken: () => string | undefined;
  identity: Identity;
  /** No recent conversation exists, so this message starts one. */
  isFirst: () => boolean;
  /** The automated agent already takes part. */
  isRunning: () => boolean;
  /** The product of this page. */
  pageProduct: () => Fields | undefined;
  settings: Settings;
}

/** The store and the currency that the visitor sees. */
const storeFields = (): Fields => {
  const { country, currency } = shopPage();
  return {
    shopifyActiveCurrencyWithFXRate: currency?.active
      ? { code: currency.active, rate: currency.rate ?? "1.0" }
      : undefined,
    shopifyCountry: country,
  };
};

/** Describe the page, the visitor and the experiments of an outgoing message. */
export const createMetadata = (source: Source) => {
  const { features, identity } = source;
  const experiments = () => {
    const given = source.settings.experiments;
    return given.size > 0 ? { experiments: Object.fromEntries(given) } : {};
  };
  const assistantFields = (): Fields => {
    if (!features.assistant()) {
      return {};
    }
    const followUps = source.followUps();
    return {
      currentPageProduct: source.pageProduct(),
      idToken: source.idToken(),
      isAiAgentConversation: true,
      smartFollowUps: followUps.length > 0 ? [...followUps] : undefined,
    };
  };
  const entryFields = (byVisitor: boolean): Fields => {
    if (!features.assistant()) {
      return {};
    }
    if (byVisitor && source.isFirst()) {
      return {
        ai_agent_message_type: "entry_customer_message",
        isExpectingAiAgentResponse: true,
      };
    }
    return source.isRunning() ? { isExpectingAiAgentResponse: true } : {};
  };
  return {
    /** Details of an ordinary message. */
    message: (extra: Fields = {}, byVisitor = true): Fields =>
      compact({
        ...(byVisitor && source.entry()),
        ...extra,
        capturedMail: source.email() || undefined,
        chatAvailability: source.availability(),
        currentUrl: window.location.href,
        revenueId: features.sales() ? identity.revenueId() : undefined,
        ...experiments(),
        ...source.campaigns(),
        ...storeFields(),
        ...assistantFields(),
        ...entryFields(byVisitor),
      }),
    /** The few details of a page that knows no conversation yet. */
    page: (extra: Fields = {}): Fields =>
      compact({ currentUrl: window.location.href, ...experiments(), ...extra }),
  };
};
export type Metadata = ReturnType<typeof createMetadata>;
