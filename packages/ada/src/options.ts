import { isFlag, isNumber, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { EventCallback } from "./events.js";
import type { ZendeskChat } from "./zendesk-chat.js";

export type MetaValue = boolean | number | string | null;
export type MetaFields = Record<string, MetaValue>;
/** Text by language code. It has to include the default language of the account. */
export type LocalizedText = Record<string, string>;
export type ThemeMode = "auto" | "dark" | "light";
export type Persistence = "normal" | "private" | "session";

export interface Branding {
  aiAgentDescription?: LocalizedText | undefined;
  aiAgentName?: LocalizedText | undefined;
  avatarUrl?: string | undefined;
  cornerStyle?: "rectangular" | "round" | undefined;
  headerColor?: string | undefined;
  headerTextColor?: string | undefined;
  launcher?: {
    backgroundColor?: string | undefined;
    iconUrl?: string | undefined;
    size?: number | undefined;
    text?: LocalizedText | undefined;
  };
  textSize?: "default" | "large" | "small" | undefined;
  tintColor?: string | undefined;
}

/** Settings that a page can also publish as `window.adaSettings`. */
export interface PageSettings {
  adaReadyCallback?: ((params: { isRolledOut: boolean }) => void) | undefined;
  align?: "auto" | "left" | "right" | undefined;
  allowMetaFieldsInReset?: boolean | undefined;
  analyticsCallback?: ((event: Fields) => void) | undefined;
  branding?: Branding | undefined;
  /** Hear that the chat takes long to start. */
  chatFrameTimeoutCallback?:
    | ((data: Fields, context: { eventKey: string }) => void)
    | undefined;
  chatterTokenCallback?: ((token: string) => void) | undefined;
  cluster?: string | null | undefined;
  conversationEndCallback?: ((event: Fields) => void) | undefined;
  crossWindowPersistence?: boolean | { enabled: boolean } | undefined;
  domain?: string | undefined;
  enableProgrammaticControl?: boolean | undefined;
  endpoint?: string | undefined;
  /** Callbacks for events by key, and for custom events of the account by name. */
  eventCallbacks?: Record<string, EventCallback> | undefined;
  /** The ID of the answer that opens a conversation. */
  greeting?: string | undefined;
  handle?: string | undefined;
  headless?: boolean | undefined;
  hideMask?: boolean | undefined;
  identityToken?: string | undefined;
  language?: string | undefined;
  lazy?: boolean | undefined;
  locale?: string | undefined;
  metaFields?: MetaFields | undefined;
  onAdaEmbedLoaded?: (() => void) | undefined;
  parentElement?: HTMLElement | string | undefined;
  privateMode?: boolean | undefined;
  rolloutOverride?: number | undefined;
  sensitiveMetaFields?: MetaFields | undefined;
  showFallbackOnTimeout?: boolean | undefined;
  /** Do not ask the bot to open the conversation. */
  skipGreeting?: boolean | undefined;
  testMode?: boolean | undefined;
  toggleCallback?: ((isOpen: boolean) => void) | undefined;
  zdChatterAuthCallback?:
    | ((callback: (token: string) => void) => void)
    | undefined;
}

export interface StartSettings extends PageSettings {
  appUrl?: string | undefined;
  appUrlFallback?: boolean | undefined;
  theme?: ThemeMode | undefined;
}

export interface AdaOptions extends StartSettings {
  handle: string;
  /** Nothing is loaded, stored or sent before consent. Defaults to true. */
  consent?: boolean | undefined;
  /** Read the account from here instead of asking Ada for it. */
  account?: Fields | undefined;
  /** Texts of other languages by code. They take precedence over the files of Ada. */
  translations?: Record<string, Record<string, string>> | undefined;
  /** Solve the human check that an account asks for, and return its token. */
  verify?: (() => Promise<string | undefined>) | undefined;
  /** Zendesk's chat SDK for accounts that hand over to Zendesk Chat. */
  zendeskChat?: ZendeskChat | undefined;
}

const names = new Set([
  "",
  "__proto__",
  "constructor",
  "initialURL",
  "introShown",
  "prototype",
  "sdkVoiceCapability",
  "test_user",
]);
const limits = { key: 256, value: 100_000 };

/** Pages without types can pass anything. */
const isMetaValue = (value: MetaValue | undefined) =>
  value === null || isText(value) || isFlag(value) || isNumber(value);

/** Leave out what the service does not accept, and shorten values that are too long. */
export const cleanFields = (
  fields: MetaFields | null | undefined
): MetaFields => {
  const cleaned = new Map<string, MetaFields[string]>();
  for (const [name, value] of Object.entries(fields ?? {})) {
    if (names.has(name) || name.length > limits.key || !isMetaValue(value)) {
      console.warn(`[Ada] The meta field "${name.slice(0, 40)}" is ignored.`);
    } else {
      cleaned.set(name, isText(value) ? value.slice(0, limits.value) : value);
    }
  }
  return Object.fromEntries(cleaned);
};

const localeTag = /^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/iu;
export const checkLocale = (locale: string | undefined) => {
  if (locale === undefined) {
    return;
  }
  if (locale.length <= 35 && localeTag.test(locale)) {
    return locale;
  }
  console.warn("[Ada] The locale is not a valid language tag and is ignored.");
};

/** Settings of the page apply first and settings of the call last. */
export const mergeSettings = (
  ...sources: (StartSettings | undefined)[]
): StartSettings => {
  const merged: StartSettings = {};
  for (const source of sources) {
    const given = Object.entries(source ?? {}).filter(
      ([, value]) => value !== undefined
    );
    const eventCallbacks = {
      ...merged.eventCallbacks,
      ...source?.eventCallbacks,
    };
    Object.assign(merged, Object.fromEntries(given), { eventCallbacks });
  }
  return merged;
};

export const persistsAcrossWindows = (settings: PageSettings) => {
  const setting = settings.crossWindowPersistence;
  return setting instanceof Object ? setting.enabled : (setting ?? true);
};
