import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { safeLink, safeMedia } from "@ownside/widget/urls";

import { fieldsIn, flagIn, listIn, read, textIn, unwrap } from "./fields.js";
import { textsOf } from "./labels.js";
import type { LocalizedText, Persistence, ThemeMode } from "./options.js";

export interface Link {
  label: string;
  newTab: boolean;
  url: string;
}
export interface Intro {
  body: string;
  cta?: Link | undefined;
  delay: number;
  duration?: number | undefined;
  emoji: boolean;
  image?: { alt: string; url: string } | undefined;
  paths: string[];
  responseId: string;
}
export interface Campaign {
  active: boolean;
  audience?: Fields | undefined;
  delay: number;
  end?: string | undefined;
  frequency: string;
  images: Record<string, { alt: string; url: string }[]>;
  key: string;
  links: Link[];
  messages: Fields;
  order?: number | undefined;
  params: Fields;
  playbookId?: string | undefined;
  start?: string | undefined;
  template: boolean;
  urls: { type: string; value: string }[];
}
export interface Notice {
  image?: string | undefined;
  links: Value;
  message: Value;
}

const linkOf = (value: Fields | undefined): Link | undefined => {
  const label = textIn(value, "ctaLabel") ?? textIn(value, "label");
  const url = safeLink(textIn(value, "ctaUrl") ?? textIn(value, "url") ?? "");
  const newTab =
    flagIn(value, "ctaOpenInNewTab") ?? flagIn(value, "openInNewTab") ?? true;
  return label && url ? { label, newTab, url } : undefined;
};
const pictureOf = (value: Fields | undefined) => {
  const url = safeMedia(textIn(value, "url") ?? "");
  return url ? { alt: textIn(value, "alt") ?? "", url } : undefined;
};

const introOf = (value: Fields | undefined): Intro | undefined =>
  value && {
    body: textIn(value, "body") ?? "",
    cta: linkOf(fieldsIn(value, "cta")),
    delay: numberOf(value.delay) ?? 0,
    duration: numberOf(value.duration),
    emoji: value.style === "Emoji",
    image: pictureOf(fieldsIn(value, "image")),
    paths: listIn(value, "paths"),
    responseId: textIn(value, "responseId") ?? "",
  };

const campaignOf = (key: string, value: Fields): Campaign => {
  const chat = fieldsIn(fieldsIn(value, "modalityConfig"), "chat");
  const images: Campaign["images"] = {};
  for (const [language, list] of Object.entries(fieldsOf(value.images))) {
    images[language] = listOf(list).flatMap(
      (item) => pictureOf(fieldsOf(item)) ?? []
    );
  }
  return {
    active: chat?.active === true,
    audience: fieldsIn(value, "audience"),
    delay: numberOf(chat?.delay) ?? 0,
    end: textIn(chat, "scheduleEnd"),
    frequency: textIn(chat, "frequency") ?? "session",
    images,
    key,
    links: listOf(value.ctas).flatMap((item) => linkOf(fieldsOf(item)) ?? []),
    messages: fieldsOf(value.messages),
    order: numberOf(value.order),
    params: fieldsOf(value.params),
    playbookId: textIn(value, "playbookId"),
    start: textIn(chat, "scheduleStart"),
    template: read(value, "isTemplate") === true,
    urls: listOf(read(chat, "urlTriggerConditions")).map((item) => ({
      type: textIn(fieldsOf(item), "type") ?? "",
      value: textIn(fieldsOf(item), "value") ?? "",
    })),
  };
};

const campaignsOf = (source: Fields) => {
  const all = {
    ...fieldsIn(source, "audienceProactiveConversations"),
    ...fieldsIn(source, "proactiveConversations"),
  };
  return Object.entries(all).flatMap(([key, value]) =>
    isFields(value) ? [campaignOf(key, value)] : []
  );
};

/** A page of the account replaces the notice during an outage. */
const noticeOf = (value: Fields | undefined): Notice | undefined => {
  if (!value) {
    return;
  }
  const icon = fieldsIn(value, "icon");
  const message = read(value, "message") ?? read(value, "description");
  const label = read(value, "buttonLabel");
  const url = read(value, "buttonUrl");
  return {
    image:
      icon?.default === false
        ? safeMedia(textIn(icon, "image") ?? "")
        : undefined,
    links: read(value, "links") ?? (label && url ? [{ label, url }] : []),
    message,
  };
};

/** Texts by language. A plain text counts as English. */
export const languagesOf = (value: Value): LocalizedText => {
  if (isText(value)) {
    return value ? { en: value } : {};
  }
  const texts = Object.entries(textsOf(value));
  return Object.fromEntries(texts.filter(([, text]) => text.trim() !== ""));
};

const buttonOf = (source: Fields, embed: Fields | undefined, tint?: string) => {
  const button = fieldsIn(source, "button") ?? fieldsIn(source, "chatButton");
  return {
    color: textIn(button, "backgroundColor") ?? tint ?? "#2563EB",
    icon: safeMedia(textIn(button, "iconPath") ?? ""),
    iconType: textIn(button, "iconType") ?? "default",
    size: numberOf(button?.size) ?? 56,
    text: languagesOf(read(embed, "buttonText")),
    textEnabled: button !== undefined && textIn(embed, "style") === "text",
  };
};

const redactionLimits = { count: 50, pattern: 256, replacement: 512 };
const redactionsOf = (source: Fields) =>
  listOf(read(source, "customRedactions"))
    .map((item) => fieldsOf(item))
    .filter((item) => {
      const pattern = textIn(item, "regex") ?? "";
      return (
        item.active === true &&
        pattern !== "" &&
        pattern.length <= redactionLimits.pattern
      );
    })
    .slice(0, redactionLimits.count)
    .map((item) => ({
      pattern: textIn(item, "regex") ?? "",
      replacement: textOf(item.replacement)?.slice(
        0,
        redactionLimits.replacement
      ),
    }));

const persistences = new Map<Value, Persistence>([
  ["normal", "normal"],
  ["private", "private"],
  ["session", "session"],
]);
const themes = new Map<Value, ThemeMode>([
  ["dark", "dark"],
  ["light", "light"],
]);
const sizes = new Map<Value, "large" | "small">([
  ["large", "large"],
  ["small", "small"],
]);

const lookOf = (source: Fields, chat: Fields | undefined) => {
  const avatar = fieldsIn(source, "avatar");
  const agent = fieldsIn(source, "agentAvatar");
  const header = flagIn(chat, "headerColorEnabled") ?? false;
  return {
    advancedColors: flagIn(chat, "advancedColorsEnabled") ?? false,
    agentImage:
      agent?.default === false
        ? (safeMedia(textIn(agent, "image") ?? "") ?? "")
        : undefined,
    avatar:
      avatar && read(avatar, "useLetter") !== true
        ? safeMedia(textIn(avatar, "image") ?? "")
        : undefined,
    description:
      (flagIn(chat, "botDescriptionEnabled") ?? true)
        ? languagesOf(read(chat, "botDescription"))
        : {},
    headerColor: header ? textIn(chat, "headerColor") : undefined,
    headerTextColor: header ? textIn(chat, "headerTextColor") : undefined,
    letter: textIn(avatar, "letter"),
    name: languagesOf(read(chat, "botName")),
    square: textIn(chat, "style") === "rectangular",
    textOverAccent: textIn(chat, "textOverAccentColor"),
    textSize: sizes.get(read(chat, "textSize")) ?? "default",
    theme: themes.get(read(chat, "theme")) ?? "auto",
    tint: textIn(source, "tint") ?? textIn(source, "tintColor"),
  };
};
export type Look = ReturnType<typeof lookOf>;

const replyLayoutOf = (chat: Fields | undefined, name: string) =>
  read(chat, name) === "carousel" ? "carousel" : "stacked";

/** Read the public settings of an account. Unknown shapes fall back to the defaults. */
export const readAccount = (body: Value) => {
  const outer = unwrap(body, "client");
  const source = unwrap(outer);
  const interfaces = fieldsIn(source, "uiSettings");
  const chat = fieldsIn(interfaces, "chat");
  const look = lookOf(source, chat);
  const outerSecurity = fieldsIn(source, "securitySettings");
  const security = fieldsIn(outerSecurity, "chat") ?? outerSecurity;
  const uploads = flagIn(chat, "fileUploadEnabled") ?? true;
  const login = fieldsIn(source, "samlLoginButton");
  return {
    button: buttonOf(source, fieldsIn(interfaces, "embed"), look.tint),
    campaigns: campaignsOf(source),
    chatEnabled:
      flagIn(source, "chatEnabled") ??
      flagIn(fieldsIn(source, "chat"), "enabled") ??
      flagIn(source, "chat") ??
      true,
    copy: Object.fromEntries(
      Object.entries(fieldsIn(source, "chatCopyOverrides") ?? {}).map(
        ([key, texts]) => [key, languagesOf(texts)]
      )
    ),
    downloadTranscript: flagIn(chat, "downloadTranscriptToggle") ?? false,
    emailTranscript: flagIn(chat, "emailTranscriptSetting") ?? true,
    features: fieldsIn(source, "features") ?? {},
    fileUpload: uploads,
    greeting: textIn(source, "greeting"),
    handle: textIn(source, "handle") ?? "",
    imageUpload: flagIn(chat, "imageUploadEnabled") ?? uploads,
    intro: introOf(fieldsIn(source, "intro")),
    language: textIn(source, "language") ?? "en",
    languages: listIn(source, "translatedLanguages"),
    login: {
      message: textIn(login, "headerMessage"),
      text: textIn(login, "text"),
      title: textIn(login, "header"),
    },
    look,
    notice: noticeOf(fieldsIn(chat, "fallbackUi")),
    partner: textIn(fieldsIn(source, "privateConfig"), "adaPartnerName")
      ?.trim()
      .slice(0, 64),
    persistence: persistences.get(source.persistence) ?? "normal",
    privacy: flagIn(source, "privacy") ?? false,
    privacyLink: safeLink(textIn(source, "privacyLink") ?? ""),
    protocols: listIn(security, "allowedProtocols"),
    redactions: redactionsOf(source),
    replyLayout: {
      narrow: replyLayoutOf(chat, "buttonLayoutMobile"),
      wide: replyLayoutOf(chat, "buttonLayoutDesktop"),
    },
    rollout: numberOf(source.rollout),
    showAllReplies: flagIn(source, "showAllQuickReplies") ?? false,
    showBranding:
      flagIn(source, "showLogo") ?? flagIn(source, "showBranding") ?? false,
    timeToExpiry: numberOf(read(source, "timeToExpiry")),
  };
};
export type Account = ReturnType<typeof readAccount>;

/** The connection carries the visitor's token, so it has to be encrypted. */
const secureSocket = (address = "") =>
  URL.canParse(address) && new URL(address).protocol === "wss:"
    ? address
    : undefined;

/** Read the settings that only the service itself needs. */
export const readService = (body: Value) => {
  const source = unwrap(body);
  return {
    pdfUpload: source.pdf_upload_enabled === true,
    sessionCookie: source.messaging_session_cookie_enabled === true,
    socket: secureSocket(
      textIn(source, "websocketEndpoint") ??
        textIn(source, "WS_GATEWAY_ENDPOINT")
    ),
    turnstileKey: textOf(source.CF_TURNSTILE_SITE_KEY),
    voiceBusy: source.voice_capacity === "busy",
    voiceLanguages: Array.isArray(source.voice_languages)
      ? listIn(source, "voiceLanguages")
      : undefined,
    zendeskMessagingAuth: source.zendeskMessagingChatterAuth === true,
  };
};
export type ServiceSettings = ReturnType<typeof readService>;
