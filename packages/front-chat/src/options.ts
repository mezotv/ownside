import { isCallable } from "@ownside/core/callable";
import {
  compact,
  copyValue,
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  numberOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { FrontChatLabels } from "./labels.js";

export type AttributeValue = boolean | number | string | undefined;
export type Attributes = Readonly<Record<string, AttributeValue>>;

export interface FrontChatContact {
  customFields?: Attributes;
  email?: string;
  name?: string;
  phone?: string;
}

/** Who the visitor is. A `userHash` from the site's server proves it. */
export interface FrontChatIdentity {
  contact?: FrontChatContact;
  customFields?: Attributes;
  email?: string;
  name?: string;
  userHash?: string;
  /** Defaults to the email address. */
  userId?: string;
}

export interface FrontChatInit extends FrontChatIdentity {
  /** The ID from Front's channel settings. */
  chatId?: string;
  color?: string;
  /** Color scheme of the widget's own element, as in CSS. */
  colorScheme?: string;
  isMobileWebview?: boolean;
  namespace?: string;
  /** Accepted for existing calls. The widget needs no nonce. */
  nonce?: string;
  notificationSound?: {
    shouldDisplayMuteButton?: boolean;
    sound?: "fun" | "twig";
    status?: "always" | "never" | "when_unfocused";
  };
  onInitCompleted?: () => void;
  shouldAlwaysScrollOnMessage?: boolean;
  shouldExpandOnShowWindow?: boolean;
  shouldHideCloseButton?: boolean;
  shouldHideExpandButton?: boolean;
  shouldHideHeader?: boolean;
  shouldMobileRefreshOnClose?: boolean;
  shouldResizeViewport?: boolean;
  shouldShowWindowOnLaunch?: boolean;
  shouldStartNewConversation?: boolean;
  useDefaultLauncher?: boolean;
  welcomeMessageAppearance?: "always" | "hidden";
}

export interface FrontChatOptions extends FrontChatInit {
  chatId: string;
  /** Start now. Set to false until the visitor agrees. */
  consent?: boolean;
  /** Replace single texts of the widget, in every language. */
  labels?: Partial<FrontChatLabels>;
  /** Keep the visitor and the conversation in this browser. On by default. */
  storage?: boolean;
}

/** What page code may pass to a command. */
export type Argument =
  | Value
  | FrontChatInit
  | ((value?: Value) => void)
  | undefined;

const reserved = new Set([
  "contact",
  "customFields",
  "nonce",
  "onInitCompleted",
]);

/** Keep attributes that the service accepts, and warn about others. */
export const readAttributes = (value: Value): Fields | undefined => {
  if (value === undefined || value === null) {
    return;
  }
  if (!isFields(value)) {
    console.warn("[Front] Attributes of the visitor must be in an object.");
    return;
  }
  const wrong = Object.entries(value).filter(
    ([, item]) =>
      !(item === undefined || isFlag(item) || isText(item) || isNumber(item))
  );
  for (const [name] of wrong) {
    console.warn(
      `[Front] The attribute ${name} is dropped. It needs a boolean, a number or a string.`
    );
  }
  return wrong.length ? undefined : copyValue(value);
};

const contactKeys = new Set(["customFields", "email", "name", "phone"]);
export const readContact = (value: Value): Fields | undefined => {
  if (!isFields(value)) {
    return;
  }
  const attributes = readAttributes(value.customFields);
  const valid =
    (value.customFields === undefined || attributes) &&
    Object.keys(value).every((name) => contactKeys.has(name));
  return valid ? copyValue(value) : undefined;
};

export interface Identity {
  contact?: Fields;
  customFields?: Fields;
  email?: string;
  name?: string;
  userHash?: string;
  userId?: string;
}

/** Read the visitor from init options or an identity command. */
export const readIdentity = (value: Fields): Identity => {
  const identity: Identity = {};
  for (const name of ["email", "name", "userHash", "userId"] as const) {
    const text = value[name];
    if (text) {
      identity[name] = String(text);
    }
  }
  const customFields = readAttributes(value.customFields);
  const contact = readContact(value.contact);
  return {
    ...identity,
    ...(customFields && { customFields }),
    ...(contact && { contact }),
  };
};

/** Globals that older snippets use instead of init options. */
export interface PageGlobals {
  FCSP?: string;
  contact?: Value;
  customFields?: Value;
  identityEmail?: string;
  identityName?: string;
  identityUserHash?: string;
  namespace?: string;
}

export interface Setup {
  appearance: Fields;
  chatId?: string;
  completed?: () => void;
  identity: Identity;
  namespace: string;
  showOnLaunch: boolean;
  startNew?: boolean;
}

const recordOf = (given: FrontChatContact | Attributes | undefined): Value =>
  given === undefined ? undefined : copyValue<Fields>({ ...given });

/** Join init options with the globals of the page. The globals win. */
export const readSetup = (init: FrontChatInit, page: PageGlobals): Setup => {
  const data: Fields = {};
  for (const [name, value] of Object.entries(init)) {
    if (!reserved.has(name) && !isCallable(value)) {
      data[name] = value;
    }
  }
  const identity = readIdentity(
    compact({
      contact: page.contact ?? recordOf(init.contact),
      customFields: page.customFields ?? recordOf(init.customFields),
      email: page.identityEmail || init.email,
      name: page.identityName || init.name,
      userHash: page.identityUserHash || init.userHash,
      userId: init.userId ?? (page.identityEmail || init.email),
    })
  );
  const { onInitCompleted } = init;
  return {
    appearance: data,
    ...(init.chatId || page.FCSP
      ? { chatId: init.chatId || page.FCSP }
      : undefined),
    ...(onInitCompleted &&
      isCallable(onInitCompleted) && { completed: onInitCompleted }),
    identity,
    namespace: page.namespace || init.namespace || "",
    showOnLaunch: init.shouldShowWindowOnLaunch === true,
    ...(isFlag(init.shouldStartNewConversation) && {
      startNew: init.shouldStartNewConversation,
    }),
  };
};

export interface Inset {
  bottom: number;
  left: number;
  right: number;
  top: number;
}
export const readInset = (value: Value): Inset => {
  const { bottom, left, right, top } = fieldsOf(value);
  const sides = [bottom, left, right, top].map((side) => numberOf(side));
  const [low, near, far, high] = sides;
  if (
    low === undefined ||
    near === undefined ||
    far === undefined ||
    high === undefined
  ) {
    throw new Error(
      "setPageInset needs numbers for bottom, left, right and top."
    );
  }
  return { bottom: low, left: near, right: far, top: high };
};
