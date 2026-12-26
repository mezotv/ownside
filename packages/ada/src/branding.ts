import { compact, fieldsOf, isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { parseColor } from "@ownside/widget/theme";

import type { Account } from "./account.js";
import { isReadable } from "./contrast.js";
import { fieldsIn, listIn, read, unwrap } from "./fields.js";
import { localized } from "./labels.js";
import { languageCode } from "./languages.js";
import type { AdaOptions, Branding, LocalizedText } from "./options.js";

const lengths = { description: 300, label: 40, name: 100 };
const languageTag = /^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/u;
const sizes = { largest: 120, smallest: 32 };

const colorOf = (...colors: (string | undefined)[]) =>
  colors.find((color) => color !== undefined && parseColor(color));

/** Texts of the page count as a whole. One bad text rejects them all. */
const wordsOf = (texts: LocalizedText | undefined, limit: number) => {
  const words = Object.entries(texts ?? {}).map(
    ([language, text]) => [languageCode(language), text.trim()] as const
  );
  const isValid = words.every(
    ([language, text]) =>
      languageTag.test(language) &&
      text !== "" &&
      text.length <= limit &&
      !/\p{Cc}/u.test(text)
  );
  return isValid && words.length > 0 ? Object.fromEntries(words) : undefined;
};
const pictureOf = (address: string | undefined) => {
  const text = address?.trim() ?? "";
  const url = URL.canParse(text) ? new URL(text) : undefined;
  return url?.protocol === "https:" && !url.username ? url.href : undefined;
};

type Given = LocalizedText | string | undefined;

/** Leave out what the page got wrong, so that the settings of the account apply. */
export const checkBranding = (branding: Branding = {}): Branding => {
  const { launcher } = branding;
  const checked: Branding = {
    ...branding,
    aiAgentDescription: wordsOf(
      branding.aiAgentDescription,
      lengths.description
    ),
    aiAgentName: wordsOf(branding.aiAgentName, lengths.name),
    avatarUrl: pictureOf(branding.avatarUrl),
    launcher: {
      ...launcher,
      iconUrl: pictureOf(launcher?.iconUrl),
      text: wordsOf(launcher?.text, lengths.label),
    },
  };
  const checks: [string, Given, Given][] = [
    [
      "aiAgentDescription",
      branding.aiAgentDescription,
      checked.aiAgentDescription,
    ],
    ["aiAgentName", branding.aiAgentName, checked.aiAgentName],
    ["avatarUrl", branding.avatarUrl, checked.avatarUrl],
    ["launcher.iconUrl", launcher?.iconUrl, checked.launcher?.iconUrl],
    ["launcher.text", launcher?.text, checked.launcher?.text],
  ];
  const dropped = checks
    .filter(([, given, kept]) => given !== undefined && kept === undefined)
    .map(([name]) => name);
  if (dropped.length > 0) {
    console.warn(
      `[Ada] These branding settings are invalid: ${dropped.join(", ")}.`
    );
  }
  return checked;
};

/** The page chooses this color first. A color that nobody could read is left out. */
const headerText = (
  own: string | undefined,
  { advancedColors, headerTextColor }: Account["look"],
  ground: string | undefined
) => {
  if (!ground) {
    if (own) {
      console.warn("[Ada] headerTextColor needs a headerColor and is ignored.");
    }
    return;
  }
  const color = colorOf(own, advancedColors ? headerTextColor : undefined);
  return color && isReadable(color, ground) ? color : undefined;
};

/** What the page and the account want the chat to look like. The page decides first. */
export const appearanceOf = (
  account: Account,
  options: AdaOptions,
  language: string
) => {
  const { branding = {} } = options;
  const { button, look } = account;
  const { launcher = {} } = branding;
  const choose = (own: LocalizedText | undefined, given: LocalizedText) =>
    localized(own, language, account.language) ??
    localized(given, language, account.language);
  const headerColor = colorOf(branding.headerColor, look.headerColor);
  const tint = colorOf(branding.tintColor, look.tint) ?? "#2563EB";
  const words = launcher.text || (button.textEnabled ? button.text : undefined);
  const textLanguage =
    [language, language.split("-")[0] ?? "", account.language].find(
      (code) => words?.[code] !== undefined
    ) ?? "en";
  const text = words?.[textLanguage];
  const { size } = launcher;
  const hasSize =
    size !== undefined &&
    Number.isInteger(size) &&
    size >= sizes.smallest &&
    size <= sizes.largest;
  return {
    agentImage: look.agentImage,
    avatar: branding.avatarUrl ?? look.avatar,
    description: choose(branding.aiAgentDescription, look.description),
    headerColor,
    headerTextColor: headerText(branding.headerTextColor, look, headerColor),
    launcher: {
      color: colorOf(launcher.backgroundColor, button.color) ?? tint,
      icon: launcher.iconUrl ?? button.icon,
      size: hasSize ? size : button.size,
      text: text?.slice(0, lengths.label),
      textLanguage,
    },
    letter: look.letter,
    square:
      branding.cornerStyle === undefined
        ? look.square
        : branding.cornerStyle === "rectangular",
    textOverAccent: look.advancedColors
      ? colorOf(look.textOverAccent)
      : undefined,
    textSize: branding.textSize ?? look.textSize,
    tint,
  };
};
export type Appearance = ReturnType<typeof appearanceOf>;

const introOf = (value: Fields | undefined) => {
  if (!value) {
    return null;
  }
  const link = fieldsIn(value, "cta");
  return compact({
    body: value.body ?? "",
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    cta: link && {
      label: read(link, "ctaLabel") ?? read(link, "label"),
      url: read(link, "ctaUrl") ?? read(link, "url"),
      openInNewTab:
        read(link, "ctaOpenInNewTab") ?? read(link, "openInNewTab") ?? true,
    },
    delay: value.delay ?? 0,
    duration: value.duration ?? null,
    paths: listIn(value, "paths"),
    responseId: read(value, "responseId") ?? "",
    style: value.style ?? "Text",
  });
};
const campaignsOf = (value: Value) => {
  if (!isFields(value)) {
    return null;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, campaign]) => {
      const source = fieldsOf(campaign);
      const audience: Fields = source.audience
        ? { audience: source.audience }
        : {};
      return [
        key,
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          key,
          order: source.order ?? null,
          messages: source.messages,
          is_template: source.is_template === true,
          params: source.params ?? null,
          modality_config: source.modality_config,
          playbook_id: source.playbook_id ?? null,
          ...audience,
        },
      ];
    })
  );
};

/** The settings that the chat publishes once at its start. */
export const startupConfig = (
  body: Value,
  account: Account,
  { launcher }: Appearance
): Fields => {
  const source = unwrap(unwrap(body, "client"));
  const chat = fieldsIn(fieldsIn(source, "uiSettings"), "chat");
  return {
    advancedColorsEnabled: account.look.advancedColors,
    allowedProtocols: account.protocols,
    button: {
      backgroundColor: launcher.color,
      iconPath: account.button.icon ?? "",
      iconType: account.button.iconType,
      size: launcher.size,
      text: launcher.text ?? "",
      textEnabled: launcher.text !== undefined,
      textLanguage: launcher.textLanguage,
    },
    chatEnabled: account.chatEnabled,
    fallbackUi: read(chat, "fallbackUi") ?? null,
    features: account.features,
    intro: introOf(fieldsIn(source, "intro")),
    proactiveConversations: campaignsOf(read(source, "proactiveConversations")),
    textOverAccentColor: account.look.textOverAccent ?? null,
    tintColor: account.look.tint,
  };
};
