import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { ChatPosition } from "@ownside/widget/chat";
import { safeMedia } from "@ownside/widget/urls";

import { accept, among, between, color, flag, merge, text } from "./checks.js";
import type { Rules } from "./checks.js";
import type { ZendeskConfig } from "./config.js";
import { isPhone } from "./device.js";
import type { PreConversation } from "./state.js";

const colorNames = [
  "action",
  "background",
  "businessMessage",
  "card",
  "conversationListBackground",
  "elevated",
  "error",
  "input",
  "message",
  "notify",
  "onAction",
  "onBackground",
  "onBusinessMessage",
  "onCard",
  "onConversationListBackground",
  "onElevated",
  "onError",
  "onInput",
  "onMessage",
  "onNotify",
  "onPrimary",
  "onSecondaryAction",
  "onSuccess",
  "primary",
  "success",
] as const;

const distance: Rules = {
  horizontal: between(0, 10_000),
  vertical: between(0, 10_000),
};
const position: Rules = {
  offset: { mobile: distance, web: distance },
  side: among("left", "right"),
};
const avatar: Rules = {
  hidden: flag,
  // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Page code names the setting.
  shape: among("square", "circle"),
  size: between(16, 64),
};
const bubble: Rules = {
  bubbleMaxWidth: between(10, 100),
  hideBubble: flag,
};
const rules: Rules = {
  common: {
    contentScale: between(50, 200),
    hideHeader: flag,
    isHideButtonVisible: flag,
    position,
    stylingPreset: among("minimalistic", "default"),
  },
  conversationList: {
    avatar,
    groupByTimestamp: flag,
    hideDivider: flag,
    hideHeader: flag,
    hideMessagePreview: flag,
    hideNewConversationButton: flag,
    hideTimestamp: flag,
  },
  messageLog: {
    aiDisclaimerPosition: among("author", "footer"),
    avatar: { ...avatar, position: among("side", "top", "top-side") },
    businessMessage: { ...bubble, bot: bubble, humanAgent: bubble },
    citations: { sources: among("button", "bulletedList", "numberedList") },
    endConversationOption: {
      position: among("auto", "headerRight", "overflowMenu"),
    },
    header: { hideAvatar: flag },
    hideHeader: flag,
    privacyNotice: among("top", "bottom"),
    streaming: { actionBlockEnabled: flag, statusesEnabled: flag },
    userMessage: bubble,
  },
  position,
  preConversation: {
    aiDisclaimerPosition: among("footer", "none"),
    privacyNotice: among("top", "bottom", "none"),
  },
  theme: Object.fromEntries(colorNames.map((name) => [name, color])),
};
const behaviorRules: Rules = {
  composer: { focus: { suppressAutoFocus: flag } },
  header: { logo: { altText: text } },
  messageLog: {
    preConversation: {
      enabled: flag,
      settings: {
        hideComposer: flag,
        icon: (value) => isText(value) && safeMedia(value) !== undefined,
        prompts: (value) => Array.isArray(value) && value.every(isText),
        subtitle: text,
        title: text,
      },
    },
  },
};

/** The appearance and behavior that page code asks for. */
export const createCustomization = (
  config: ZendeskConfig,
  note: (message: string) => void
) => {
  let look: Fields = {};
  let behavior: Fields = {};
  const part = (...names: readonly string[]) => {
    let current: Fields = look;
    for (const name of names) {
      current = fieldsOf(current[name]);
    }
    return current;
  };
  return {
    get altText() {
      return textOf(fieldsOf(fieldsOf(behavior.header).logo).altText) ?? "";
    },
    /** Values for the custom properties of the messenger. */
    get colors() {
      const { colors } = config;
      const chosen = part("theme");
      const onPrimary = textOf(chosen.onPrimary);
      return {
        ...(colors.primary && { primary: colors.primary }),
        ...(colors.message && { message: colors.message }),
        ...(colors.action && { action: colors.action }),
        ...(onPrimary && { onPrimary }),
        ...chosen,
      };
    },
    get keepsFocus() {
      return (
        fieldsOf(fieldsOf(behavior.composer).focus).suppressAutoFocus === true
      );
    },
    part,
    get position(): ChatPosition {
      const chosen = merge(part("position"), part("common", "position"));
      const place = isPhone() ? "mobile" : "web";
      const offset = {
        ...config.offset[place],
        ...fieldsOf(fieldsOf(chosen.offset)[place]),
      };
      return {
        horizontal: numberOf(offset.horizontal) ?? 0,
        side:
          chosen.side === "left" || chosen.side === "right"
            ? chosen.side
            : config.side,
        vertical: numberOf(offset.vertical) ?? 0,
      };
    },
    get preConversation(): PreConversation | undefined {
      const { enabled, settings } = fieldsOf(
        fieldsOf(behavior.messageLog).preConversation
      );
      if (enabled !== true) {
        return;
      }
      const { hideComposer, icon, prompts, subtitle, title } =
        fieldsOf(settings);
      return {
        hideComposer: hideComposer === true,
        icon: textOf(icon),
        prompts: listOf(prompts).filter(isText),
        subtitle: textOf(subtitle) ?? config.description,
        title: textOf(title) ?? config.title,
      };
    },
    setBehavior(value: Value) {
      behavior = merge(
        behavior,
        accept(value, behaviorRules, "behavior", note)
      );
    },
    setLook(value: Value) {
      look = merge(look, accept(value, rules, "customization", note));
    },
  };
};
export type Customization = ReturnType<typeof createCustomization>;
export type ColorName = (typeof colorNames)[number];
