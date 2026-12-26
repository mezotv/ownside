import { fieldsOf, textOf } from "@ownside/core/values";
import { createChat } from "@ownside/widget/chat";
import type { Chat, ChatHandlers } from "@ownside/widget/chat";
import { parseColor, readableOn } from "@ownside/widget/theme";

import type { Settings } from "./app.js";
import type { Availability } from "./availability.js";
import type { Account } from "./config.js";
import { isNarrow } from "./features.js";
import { homeColors } from "./home-colors.js";
import type { GorgiasOptions } from "./options.js";
import { styles } from "./styles.js";
import type { Texts } from "./texts.js";
import { showsAt } from "./visibility.js";

const margin = 20;
export const chatHeights = [100, 90, 80, 70];
export const alignments = [
  "bottom-left",
  "bottom-right",
  "top-left",
  "top-right",
];

/** Text beside the launcher icon, for accounts that show one. */
export const launcherTextOf = (
  { decoration, texts: given, translations }: Account,
  texts: Texts
) => {
  if (decoration.launcherText === undefined) {
    return "";
  }
  const own = fieldsOf(fieldsOf(translations[texts.language]).texts);
  const isSet =
    texts.isChanged("chatWithUs") ||
    [given, own].some(({ chatWithUs }) => textOf(chatWithUs));
  return isSet ? texts.app("chatWithUs") : decoration.launcherText;
};

/** Create the launcher and the panel in the colors of the account. */
export const openWidget = (
  {
    account,
    options,
    texts,
  }: {
    account: Account;
    options: GorgiasOptions;
    texts: Texts;
  },
  handlers: ChatHandlers
) => {
  const { fontFamily, mainColor } = account.decoration;
  const launcherText = launcherTextOf(account, texts);
  const chat = createChat({
    ...handlers,
    id: "gorgias-chat-container",
    labels: {
      attach: "Add attachment",
      back: texts.portal("goBack"),
      close: "Close chat widget",
      closePanel: "Close",
      open: "Open chat widget",
      send: "Send message",
      // Read on each drawing, so that texts of the page apply at once.
      status: {
        get failed() {
          return texts.app("messageNotDelivered");
        },
        get read() {
          return texts.app("messageDelivered");
        },
        get sending() {
          return texts.app("messageSending");
        },
        get sent() {
          return texts.app("messageDelivered");
        },
      },
      typing: (name) => name,
      unread: (count) =>
        count === 1 ? "1 unseen message" : `${count} unseen messages`,
    },
    lang: texts.language.replace("cz", "cs"),
    ...(launcherText && { launcherText }),
    styles,
    theme: {
      accent: mainColor,
      ...(options.accountFont !== false && {
        fontFamily: `${fontFamily}, system-ui, sans-serif`,
      }),
    },
    title: account.name,
  });
  const { element } = chat.host;
  element.role = "region";
  element.ariaLabel = "Live chat";
  const home = homeColors(mainColor);
  element.style.setProperty("--gorgias-home-end", home.end);
  element.style.setProperty("--gorgias-home-start", home.start);
  element.style.setProperty("--gorgias-home-text", home.text);
  element.toggleAttribute(
    "data-solid",
    account.flag("chat-client-ui-launcher-gorgias-color")
  );
  if (options.contrastColor === false) {
    element.style.setProperty("--ownside-on-accent", "#ffffff");
  }
  return chat;
};

const offlineColors = { contrast: "#ebebeb", plain: "#c3c8d0" };
/** Color the files that the visitor sends. They turn grey while nobody can answer. */
export const colorBubbles = (
  { host }: Chat,
  { decoration, flag }: Account,
  { contrastColor }: GorgiasOptions,
  online: boolean
) => {
  const keepsColor =
    flag("chat-control-outside-business-hours-color") &&
    decoration.keepsColorOffline;
  const grey =
    contrastColor === false ? offlineColors.plain : offlineColors.contrast;
  const offline = keepsColor ? decoration.mainColor : grey;
  const color = online ? decoration.conversationColor : offline;
  const channels = parseColor(color);
  const { style } = host.element;
  if (!channels) {
    style.removeProperty("--gorgias-bubble");
    style.removeProperty("--gorgias-on-bubble");
    return;
  }
  style.setProperty("--gorgias-bubble", `rgb(${channels.join(", ")})`);
  style.setProperty(
    "--gorgias-on-bubble",
    contrastColor === false ? "#ffffff" : readableOn(color)
  );
};

interface Placement {
  account: Account;
  availability: Availability;
  chat: Chat;
  /** Someone used the chat a moment ago, so it stays outside the hours. */
  lingers: boolean;
  isWithheld: boolean;
  settings: Settings;
}
/** Apply the switches that decide where the chat is. Returns whether a launcher shows. */
export const placeWidget = ({
  account,
  availability,
  chat,
  isWithheld,
  lingers,
  settings,
}: Placement) => {
  const { alignment, offsetX, offsetY } = settings.position;
  const { dataset, style } = chat.host.element;
  chat.setPosition({
    horizontal: margin + offsetX,
    side: alignment.endsWith("left") ? "left" : "right",
    vertical: margin + offsetY,
  });
  dataset.vertical = alignment.startsWith("top") ? "top" : "bottom";
  chat.host.element.toggleAttribute(
    "data-large",
    account.flag("chat-takes-more-real-estate") && account.decoration.isLarge
  );
  style.setProperty("--gorgias-height", String(settings.chatHeight / 100));
  style.display = settings.hidden ? "none" : "";
  const visible =
    !account.deactivated &&
    !isWithheld &&
    showsAt(account.visibility, window.location.href);
  const offered =
    !(settings.hideOnMobile && isNarrow()) &&
    !(settings.hideOutsideHours && !lingers && !availability.hours.isOpen());
  if (visible !== chat.isVisible) {
    chat.setVisible(visible);
  }
  return visible && offered && !settings.hidden;
};
