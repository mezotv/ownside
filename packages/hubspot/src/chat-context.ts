import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { ChatSettings } from "./chat-api.js";
import {
  chatCookies,
  chatDomain,
  lifetimes,
  readChatCookie,
  saveChatCookie,
} from "./chat-cookies.js";
import { readDevice } from "./chat-device.js";

/** The globals with which a page prepares the chat. */
export interface ChatPageSettings {
  hsConversationsSettings?: ChatSettings;
  hsVars?: Fields;
  /** For apps that show the chat in a page of their own. */
  messagesConfig?: { iFrameDomain?: string; messagesPageUri?: string };
}
export interface ChatPlaceOptions {
  api: string;
  app: string;
  /** Whether HubSpot may hear about the visitor of the tracker. */
  knowsVisitor: () => boolean;
  page: ChatPageSettings;
  portalId: string;
  settings: () => ChatSettings;
}

const newId = () => crypto.randomUUID().replaceAll("-", "");
const opensByAddress = () => /#hs-chat-open/iu.test(location.href);
/** Whether the chat should start open, as far as the page or visitor say so. */
export const startsOpen = (isInline: boolean) => {
  const saved = readChatCookie(chatCookies.isOpen);
  if (!isInline && saved) {
    return saved === "true";
  }
  return isInline || opensByAddress() || undefined;
};
/** An address may hold an email address that is already encoded. */
const plainEmail = (email: string) => {
  try {
    return email.includes("@") ? email : decodeURIComponent(email);
  } catch {
    return email;
  }
};
const pageAddress = () => {
  try {
    return location.href === "about:srcdoc"
      ? (window.top?.location.href ?? location.href)
      : location.href;
  } catch {
    // The page is itself in a frame from another site.
    return location.href;
  }
};

/** What the chat tells HubSpot about the visitor and the page. */
export const chatContext = ({
  api,
  app,
  knowsVisitor,
  page,
  portalId,
  settings,
}: ChatPlaceOptions) => {
  const known = readChatCookie(chatCookies.visitor);
  const isKnown = /[a-z\d]{32}/iu.test(known);
  if (isKnown) {
    saveChatCookie(chatCookies.visitor, known, lifetimes.sixMonths);
  }
  const visitor = isKnown ? known : newId();
  const uuid = newId();
  const { referrer } = document;
  const tracked = {
    hssc: readChatCookie("__hssc"),
    hstc: readChatCookie("__hstc"),
    hubspotUtk: readChatCookie("hubspotutk"),
  };
  const trackedFacts = () =>
    knowsVisitor() ? tracked : { hssc: "", hstc: "", hubspotUtk: "" };
  const globalCookieOptOut = readChatCookie("__hs_opt_out");
  const origin = page.messagesConfig?.iFrameDomain || app;
  let isFirstSession = !isKnown;
  let { identificationEmail = "", identificationToken = "" } = settings();

  const facts = (): Fields => {
    const device = readDevice();
    const current = settings();
    const isInline = Boolean(current.inlineEmbedSelector);
    const startOpen = startsOpen(isInline);
    const { hstc, hubspotUtk } = trackedFacts();
    return {
      domain: chatDomain(),
      enableWidgetCookieBanner: current.enableWidgetCookieBanner ?? false,
      globalCookieOptOut,
      hideScrollToButton: current.hideScrollToButton ?? true,
      hideWelcomeMessage: Boolean(readChatCookie(chatCookies.noWelcome)),
      hstc,
      inApp53: false,
      inline: isInline,
      isAttachmentDisabled: current.disableAttachment ?? false,
      isFirstVisitorSession: isFirstSession,
      isFullscreen: current.isFullscreen ?? false,
      isIOSMobile: device.isPhoneFromApple,
      isInCMS: page.hsVars !== undefined,
      isInitialInputFocusDisabled:
        isInline && (current.disableInitialInputFocus ?? false),
      messagesUtk: visitor,
      mobile: device.isMobile,
      mobileSafari: device.isAppleMobile,
      url: location.href,
      uuid,
      ...(startOpen !== undefined && { startOpen }),
      ...(hubspotUtk && { hubspotUtk }),
      ...(current.hideNewThreadLink && { hideNewThreadLink: true }),
    };
  };
  return {
    facts,
    frameAddress() {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(facts())) {
        query.set(name, String(value));
      }
      return `${origin}/conversations-visitor/${portalId}/threads/utk/${visitor}?${query}`;
    },
    identity: () => ({ identificationEmail, identificationToken }),
    markReturning() {
      isFirstSession = false;
    },
    origin,
    pageAddress: () => page.messagesConfig?.messagesPageUri || pageAddress(),
    /** Read the identity again, which the page may have set by now. */
    refreshIdentity() {
      ({ identificationEmail = "", identificationToken = "" } = settings());
    },
    requestAddress() {
      const { hssc, hstc, hubspotUtk } = trackedFacts();
      const query = new URLSearchParams({
        "conversations-embed": "static-1.29497",
        messagesUtk: visitor,
        mobile: String(readDevice().isMobile),
        portalId,
        traceId: visitor,
      });
      const optional = {
        __hssc: hssc,
        __hstc: hstc,
        email: identificationEmail && plainEmail(identificationEmail),
        hubspotUtk,
        identificationToken,
        referrer,
      };
      for (const [name, value] of Object.entries(optional)) {
        if (value) {
          query.set(name, value);
        }
      }
      const isHosted =
        page.hsVars !== undefined ||
        document
          .querySelector('meta[name="x-hs-portals-instance-id"]')
          ?.getAttribute("content");
      if (isHosted) {
        return `/_hcms/livechat/widget?${query}`;
      }
      if (/Hub[sS]pot ?Mobile ?SDK/u.test(navigator.userAgent)) {
        const flow = new URLSearchParams(location.search).get("chatflow");
        query.set("chatflow", flow ?? "");
        return `${api}/livechat-public/v1/message/public/mobile?${query}`;
      }
      return `${api}/livechat-public/v1/message/public?${query}`;
    },
    uuid,
  };
};
export type ChatContext = ReturnType<typeof chatContext>;

/** What an account's answer says about the look and time of its chat. */
export const readAnswer = (answer: Fields) => {
  const message = fieldsOf(answer.message);
  const launcher = textOf(message.launcherType) || "DEFAULT";
  const isAutomatic =
    Boolean(answer.routingRuleDefinitionAI || answer.systemChatflow) &&
    (launcher === "PILL" || launcher === "DEFAULT");
  return { isAutomatic, launcher, message };
};
/** How long the chat stays away, in milliseconds. */
export const delayOf = (answer: Fields, isMobile: boolean) => {
  const { isAutomatic, message } = readAnswer(answer);
  const { enabled, timeDelaySeconds } = fieldsOf(
    fieldsOf(message.clientTriggers).displayOnTimeDelay
  );
  const isAtOnce = isMobile
    ? message.popMessageOnSmallScreens
    : isAutomatic || message.popOpenWidget || message.popOpenWelcomeMessage;
  return enabled && !isAtOnce ? 1000 * Number(timeDelaySeconds) : undefined;
};
