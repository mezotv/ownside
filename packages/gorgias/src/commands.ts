import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { paths } from "./app.js";
import { alignments, chatHeights } from "./appearance.js";
import { version } from "./config.js";
import { isEmail } from "./email.js";
import type { EventSystem } from "./events.js";
import type { Running } from "./runtime.js";
import {
  fetchStarters,
  starterMetadata,
  trackStarters,
} from "./starter-data.js";
import { isCart } from "./storefront.js";

const pages = ["chat", "conversation", "homepage"] as const;
export type GorgiasPage = (typeof pages)[number];
export interface GorgiasPosition {
  alignment: "bottom-left" | "bottom-right" | "top-left" | "top-right";
  offsetX: number;
  offsetY: number;
}
export interface GorgiasHours {
  businessHours: { days: number[]; fromTime: string; toTime: string }[];
  timezone: string;
}

const experiments = new Set(["ai-agent", "chat", "shopping-assistant"]);
const offsets = { highest: 200, lowest: -20 };
const exampleEmail = "user@example.com";
const exampleMessage = "the message";

const isOffset = (value: Value) => {
  const offset = numberOf(value);
  return (
    offset !== undefined &&
    Number.isInteger(offset) &&
    offset >= offsets.lowest &&
    offset <= offsets.highest
  );
};
const readPosition = (value: Value) => {
  const { alignment, offsetX, offsetY } = fieldsOf(value);
  const name = textOf(alignment) ?? "";
  if (!alignments.includes(name) || !isOffset(offsetX) || !isOffset(offsetY)) {
    throw new Error(
      "Invalid type for position, please refer to the documentation for more information"
    );
  }
  return {
    alignment: name,
    offsetX: numberOf(offsetX) ?? 0,
    offsetY: numberOf(offsetY) ?? 0,
  };
};
const isHours = (value: Value) => {
  const { businessHours, timezone } = fieldsOf(value);
  return (
    isText(timezone) &&
    Array.isArray(businessHours) &&
    businessHours
      .map(fieldsOf)
      .every(
        ({ days, fromTime, toTime }) =>
          Array.isArray(days) && isText(fromTime) && isText(toTime)
      )
  );
};

const warnRetired = (name: string) =>
  console.warn(
    `GorgiasChat.${name}() method is now deprecated, for more details please see https://updates.gorgias.com/publications/chat-contact-form-is-now-enabled-for-everyone.`
  );

const emailProblem = (rule: string) =>
  new Error(`[GorgiasChat.captureUserEmail] - first parameter must be ${rule}`);

/**
 * Send something without leaving the page the visitor sees. A chat that ends before it
 * was connected drops the message, and the promise settles all the same.
 */
const deliver = ({ app, whenConnected }: Running, content: Fields) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const settle = () => resolve(null);
  app.signal.addEventListener("abort", settle, { once: true });
  whenConnected(() => {
    app.conversation.send(content);
    app.signal.removeEventListener("abort", settle);
    settle();
  });
  return promise;
};

/**
 * The page API of the chat. It stays the same object while runs start and stop.
 * Calls without a run change nothing and return nothing.
 */
export const createApi = (
  events: EventSystem,
  running: () => Running | undefined
) => {
  const withRun = (task: (run: Running) => void) => {
    const run = running();
    if (run) {
      task(run);
    }
  };
  /** Change the switches, then draw everything that depends on them. */
  const change = (task: (run: Running) => void) =>
    withRun((run) => {
      task(run);
      run.place();
    });
  const settingsApi = {
    disableAttachments: () =>
      change(({ app }) => {
        app.settings.attachments = false;
      }),
    disableCartButton: () =>
      change(({ app }) => {
        app.settings.cartButton = false;
      }),
    disableContactForm: () => warnRetired("disableContactForm"),
    /** Kept for old pages. The published chat stores this choice and never uses it. */
    disableOfflineMode() {
      // The opening hours and the agents decide.
    },
    disableSSP: () =>
      change(({ app }) => {
        app.settings.self = false;
      }),
    disableSegment: () =>
      change(({ app }) => {
        app.settings.tracking = false;
      }),
    enableContactForm: () => warnRetired("enableContactForm"),
    /** Kept for old pages. The published chat stores this choice and never uses it. */
    enableOfflineMode() {
      // The opening hours and the agents decide.
    },
    hideChat: (hidden: boolean) =>
      change(({ app }) => {
        app.settings.hidden = hidden;
      }),
    hideOnMobile: (hidden: boolean) =>
      change(({ app }) => {
        app.settings.hideOnMobile = hidden;
      }),
    hideOutsideBusinessHours: (hidden: boolean) =>
      change(({ app }) => {
        app.settings.hideOutsideHours = hidden;
      }),
    /** Kept for old pages. The published chat ignores this call too. */
    hidePoweredBy(_hidden?: boolean) {
      // The chat shows no such line.
    },
    overrideCartButtonClick: (
      onPress: (url: string) => Promise<boolean> | boolean
    ) =>
      withRun(({ app }) => {
        app.settings.onCartButton = onPress;
      }),
    privacyPolicyRequired: () =>
      change(({ app }) => {
        app.settings.privacyRequired = true;
      }),
    setChatHeight(percentage: number) {
      if (!chatHeights.includes(percentage)) {
        throw new Error(
          "[GorgiasChat.setChatHeight] - percentage must be one of 100, 90, 80, 70"
        );
      }
      change(({ app }) => {
        app.settings.chatHeight = percentage;
      });
    },
    setChatLayout(layout: "docked" | "regular") {
      if (!["docked", "regular"].includes(layout)) {
        throw new Error(
          "[GorgiasChat.setChatLayout] - first parameter must be 'regular' or 'docked'"
        );
      }
      change(({ app }) => {
        app.settings.layout = layout;
      });
    },
    setCustomBusinessHours(hours: GorgiasHours) {
      const given: Fields = { ...hours };
      if (!isHours(given)) {
        throw new Error(
          "Invalid type for business hours, please refer to the documentation for more information"
        );
      }
      change(({ app }) => app.availability.setHours(given));
    },
    setExperiment: (name: string, enabled: boolean) =>
      change(({ app }) => {
        if (experiments.has(name)) {
          app.settings.experiments.set(name, Boolean(enabled));
        }
      }),
    setPosition(position: GorgiasPosition) {
      const next = readPosition({ ...position });
      change(({ app }) => {
        app.settings.position = next;
      });
    },
    /** Kept for old pages. Nothing in the published chat reads this value. */
    setPrivacyPolicyPositioning(_position?: string) {
      // The line about privacy has one place.
    },
    setShopifyContext(domain?: string) {
      if (domain !== undefined) {
        const problem = `[GorgiasChat.setShopifyContext] - the permanent domain must match a .myshopify.com URL of a shop`;
        if (!domain.includes(".myshopify.com")) {
          throw new Error(problem);
        }
        if (domain.startsWith("http")) {
          throw new Error(`${problem} without the http(s) prefix`);
        }
      }
      change(({ app }) => {
        app.settings.shopDomain = domain ?? app.settings.shopDomain;
      });
      return {
        permanentDomain: domain ?? running()?.app.settings.shopDomain,
      };
    },
    setShouldOpenLinksInNewPage(newPage: boolean) {
      if (newPage !== Boolean(newPage)) {
        throw new Error(
          "[GorgiasChat.setShouldOpenLinksInNewPage] - first parameter must be a boolean"
        );
      }
      change(({ app }) => {
        app.settings.linksInNewPage = newPage;
      });
    },
    showTranslationKeys: (show: boolean) =>
      change(({ app }) => app.texts.showKeys(show)),
    toggleStartChat: (enabled: boolean) =>
      change(({ app }) => {
        app.settings.startButton = enabled;
      }),
    updateSSPTexts: (texts: Record<string, string>) =>
      change(({ app }) => app.texts.updatePortal(texts)),
    updateTexts: (texts: Record<string, string>) =>
      change(({ app }) => app.texts.updateApp(texts)),
  };

  return {
    ...settingsApi,
    captureShopifyCart(cart: Fields) {
      const given = fieldsOf(cart);
      if (!isCart(given)) {
        throw new Error(
          "[GorgiasChat.sendShopifyCart] - the cart should be a valid cart object (cf. https://shopify.dev/docs/themes/ajax-api)"
        );
      }
      withRun(({ storefront, whenConnected }) =>
        whenConnected(() => {
          void storefront.share(given);
        }, "shopify-cart")
      );
    },
    captureUserEmail(email: string) {
      if (!isText(email) || !isEmail(email)) {
        throw emailProblem("a valid email");
      }
      if (email === exampleEmail) {
        throw emailProblem("a real email");
      }
      withRun(({ app }) => app.reportEmail(email));
    },
    close: () => withRun(({ app }) => app.chat.close()),
    createChatCampaign: (campaign: Fields) =>
      withRun(({ campaigns }) => campaigns.add(campaign)),
    disableChatCampaigns: () => withRun(({ campaigns }) => campaigns.disable()),
    /** The published chat adds the script of another company here. */
    enableAccessiBe: () =>
      console.warn(
        "GorgiasChat.enableAccessiBe() loads no script here. Add accessiBe to the page yourself."
      ),
    enableChatCampaigns: () => withRun(({ campaigns }) => campaigns.enable()),
    enableConversationStarters: () =>
      withRun(({ starters }) => starters.enable()),
    async fetchConversationStarters(request: {
      apiUrl: string;
      appIdentifier: string;
      parameters: Record<string, string>;
    }): Promise<Fields[]> {
      const run = running();
      if (!run) {
        return [];
      }
      try {
        const found = await fetchStarters(run.app, request);
        return found.map((starter) => ({
          ...starter,
        }));
      } catch (error) {
        console.error("Failed to fetch conversation starters", error);
        return [];
      }
    },
    getBundleVersion: () => version,
    getExperiment: (name: string) =>
      running()?.app.settings.experiments.get(name) === true,
    getExperiments: (): Record<string, Value> =>
      Object.fromEntries(running()?.app.settings.experiments ?? []),
    getLanguage: () => running()?.app.texts.language,
    getPage: () => running()?.router.path ?? "/",
    isBusinessHours: () => running()?.app.availability.hours.isOpen(),
    isChatOnline: () => running()?.app.availability.online,
    isChatRendered: () => running() !== undefined,
    isOpen: () => {
      const run = running();
      return run !== undefined && run.app.chat.isOpen && !run.dock.isSheet;
    },
    /** Forget the loaded orders. The customer stays signed in. */
    logoutSSP: () => withRun(({ app }) => app.portal.forgetOrders()),
    off: events.off,
    on: events.on,
    open: () =>
      withRun(({ app, open }) => {
        open();
        void app.availability.refresh();
      }),
    /** Try a flow without creating tickets. */
    previewFlow: (flow: {
      flowId: string;
      flowLabel: string;
      flowLanguage: string;
    }) =>
      withRun(({ router }) =>
        router.replace(paths.flow, {
          id: flow.flowId,
          label: flow.flowLabel,
          language: flow.flowLanguage,
          preview: true,
        })
      ),
    printLabelDictionary() {
      const { sspTexts = {}, texts = {} } = running()?.app.texts.all() ?? {};
      // oxlint-disable-next-line sort-keys -- Pages see the keys in the order of the original.
      return { texts, sspTexts };
    },
    /** Ask a suggested question from a button of the page. */
    async sendConversationStarter(request: {
      conversationStarter: { id: string; text: string };
      productUrl?: string;
      trackingMetadata?: Fields;
    }) {
      const run = running();
      if (!run) {
        return;
      }
      const { conversationStarter, productUrl, trackingMetadata } = request;
      const { id, text } = conversationStarter;
      const metadata = await starterMetadata(
        run.app,
        run.store,
        { ...trackingMetadata, conversationStarterId: id },
        productUrl
      );
      if (!run.app.signal.aborted) {
        await deliver(run, { html: text, metadata, text });
      }
    },
    /** Send this as the visitor, once the chat is connected. */
    async sendMessage(message: string, metadata?: Fields) {
      if (message === exampleMessage) {
        console.warn(
          `You might have used the example value "${exampleMessage}" from our documentation`
        );
      }
      const run = running();
      if (run) {
        await deliver(run, {
          html: message,
          text: message,
          ...(isFields(metadata) && { metadata }),
        });
      }
    },
    /** Add CSS of the page to the suggested questions. */
    setConversationStartersStyles(css: string) {
      if (!isText(css)) {
        throw new Error(
          "[GorgiasChat.setConversationStartersStyles] - first parameter must be a string"
        );
      }
      withRun(({ starters }) => starters.style(css));
    },
    setCurrentInput: (text: string) =>
      withRun(({ app }) => app.chat.composer.setValue(text)),
    setPage(page: GorgiasPage) {
      if (!pages.includes(page)) {
        const names = pages.map((name) => `'${name}'`).join(", ");
        throw new Error(
          `\`Page\` parameter should be one of ${names}, got '${page}'`
        );
      }
      withRun(({ showPage }) => showPage(page));
    },
    trackConversationStartersDisplayed: (
      starters: readonly Fields[],
      location: string
    ) => withRun(({ app }) => trackStarters(app, starters, location)),
  };
};
export type GorgiasApi = ReturnType<typeof createApi>;
