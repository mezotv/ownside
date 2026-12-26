import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { accountMarkup, isPassiveAddress } from "@ownside/widget/markup";

import { drawIcon } from "./muse-icons.js";
import type { MuseSettings } from "./muse-settings.js";
import { longestQuestion } from "./muse-settings.js";
import { museStyle } from "./muse-styles.js";
import { createStyle } from "./styles.js";

const pictureTypes = "image/jpeg, image/gif, image/png, image/heic";

/** Show a picture of the account. Data addresses of images pass as well. */
export const setPicture = (picture: HTMLImageElement, address: string) => {
  if (address && isPassiveAddress(address)) {
    picture.src = address;
  }
};
const box = (className: string, ...children: Child[]) =>
  element("div", { class: className }, ...children);
const pressable = (className: string, label: string, ...children: Child[]) =>
  element(
    "div",
    { "aria-label": label, class: className, role: "button", tabindex: 0 },
    ...children
  );
/** Run a task on a click and on Enter. */
export const onPress = (target: HTMLElement, task: (event: Event) => void) => {
  target.addEventListener("click", task);
  target.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      task(event);
    }
  });
};

/** One place to type a question, with its buttons and its counter. */
const createComposer = (
  { isImageSearchOn, isNewLayout, placeholder, searchIcon }: MuseSettings,
  { isChat, picker }: { isChat: boolean; picker?: HTMLInputElement | undefined }
) => {
  const layout = isNewLayout ? " new-layout" : "";
  const attributes = {
    "aria-label": "Ask a question",
    class: `dy-muse-message-input-field${layout}${isImageSearchOn ? " adjust-search-muse-padding" : ""}`,
    maxlength: longestQuestion,
    placeholder,
  };
  const field = isNewLayout
    ? element("input", { ...attributes, type: "text" })
    : element("textarea", attributes);
  const sendButton = element(
    "button",
    {
      "aria-label": "Send message",
      class: `dy-muse-message-input-btn${layout}`,
      type: "button",
    },
    drawIcon("send")
  );
  const searchButton = element("button", {
    "aria-label": "Search by image",
    class: `dy-muse-search-by-image-btn dy-muse-message-input-btn${isImageSearchOn ? "" : " dy-muse-hidden"}`,
    type: "button",
  });
  if (isImageSearchOn) {
    if (searchIcon) {
      const picture = element("img", {
        class: "dy-muse-search-by-image-img",
        draggable: "false",
      });
      setPicture(picture, searchIcon);
      searchButton.append(picture);
    } else {
      searchButton.append(drawIcon("photo"));
    }
  }
  return {
    counter: box("dy-muse-message-input-counter"),
    field,
    isChat,
    root: box(
      `dy-muse-message-input${layout}`,
      searchButton,
      picker,
      field,
      sendButton
    ),
    searchButton,
    sendButton,
  };
};
export type Composer = ReturnType<typeof createComposer>;

const createHeader = ({ logo, name }: MuseSettings, ...buttons: Child[]) => {
  const picture = element("img", {
    alt: "",
    class: "dy-muse-rounded-image",
    draggable: "false",
  });
  setPicture(picture, logo);
  const title = box("dy-muse-header-title", accountMarkup(name));
  return { buttons: box("dy-muse-header-right", ...buttons), picture, title };
};
const closeButton = () =>
  pressable("dy-muse-header-close", "Close", drawIcon("close"));

const createDisclaimer = (
  { disclaimer, disclaimerLinks }: MuseSettings,
  place: string
) =>
  box(
    `dy-muse-welcome-disclaimer ${place}`,
    box("dy-muse-welcome-disclaimer-text", accountMarkup(disclaimer)),
    box(
      "dy-muse-welcome-disclaimer-url",
      ...[0, 1].map((index) => {
        const { address, text } = disclaimerLinks[index] ?? {};
        return element(
          "a",
          { class: "disclaimer-url", href: address, target: "_blank" },
          text ? accountMarkup(text) : null
        );
      })
    )
  );

/** The first screen with a grid of products. */
const createGridScreen = (settings: MuseSettings, picker: HTMLInputElement) => {
  const close = closeButton();
  const { buttons, picture, title } = createHeader(settings, close);
  title.id = "dy-muse-chat-title";
  const desktop = createComposer(settings, { isChat: false });
  const mobile = createComposer(settings, { isChat: false, picker });
  const suggestions = [
    box("dy-muse-suggestions-wrapper desktop"),
    box("dy-muse-suggestions-wrapper mobile"),
  ];
  const mobileDisclaimer = createDisclaimer(settings, "mobile");
  const grid = element("ul", { class: "dy-muse-grid-container" });
  const root = element(
    "div",
    { id: "dy-welcome-screen" },
    box("dy-muse-header", picture, title, buttons),
    box(
      "dy-muse-welcome-input-wrapper desktop",
      box(
        "dy-muse-message-wrapper",
        desktop.root,
        desktop.counter,
        suggestions[0]
      )
    ),
    box("dy-welcome-screen-content", grid),
    box(
      "dy-muse-welcome-input-wrapper mobile",
      box(
        "dy-muse-welcome-input-container mobile",
        box(
          "dy-muse-message-wrapper",
          mobile.root,
          mobile.counter,
          suggestions[1]
        )
      ),
      mobileDisclaimer
    ),
    createDisclaimer(settings, "desktop")
  );
  return {
    close,
    composers: [desktop, mobile],
    grid,
    list: undefined,
    mobileDisclaimer,
    root,
    suggestions,
  };
};
/** The first screen with a greeting and a list of questions. */
const createPlainScreen = (
  settings: MuseSettings,
  picker: HTMLInputElement
) => {
  const close = closeButton();
  const { buttons, picture, title } = createHeader(settings, close);
  title.id = "dy-muse-chat-title";
  const composer = createComposer(settings, { isChat: false, picker });
  const list = element("ul", { class: "dy-muse-welcome-suggestions-list" });
  const root = element(
    "div",
    { id: "dy-welcome-screen" },
    box("dy-muse-header", buttons),
    box(
      "dy-welcome-screen-content",
      picture,
      title,
      box("dy-muse-header-description", accountMarkup(settings.welcome)),
      composer.root,
      composer.counter,
      box("dy-muse-welcome-suggestions", list)
    ),
    box("dy-muse-welcome-disclaimer", accountMarkup(settings.disclaimer))
  );
  return {
    close,
    composers: [composer],
    grid: undefined,
    list,
    mobileDisclaimer: undefined,
    root,
    suggestions: [],
  };
};

/** Where a visitor cuts an item out of a picture. */
const createCropScreen = (isOn: boolean) => {
  const picture = element("img", { alt: "", id: "dy-muse-image-cropper" });
  picture.style.cssText = "display:none;width:100%;height:calc(100vh - 350px)";
  const close = pressable("", "Cancel", drawIcon("close"));
  close.id = "dy-close-image-button-svg-wrapper";
  const confirm = element(
    "button",
    {
      "aria-label": "Search with this part",
      id: "crop-button",
      type: "button",
    },
    drawIcon("confirm")
  );
  const stage = element("div", {}, picture);
  const root = element(
    "div",
    { id: "dy-muse-messages-image-cover-wrapper" },
    ...(isOn
      ? [
          element(
            "div",
            { id: "dy-close-image-button" },
            element("span", {}, "Crop to select an item")
          ),
          close,
          element(
            "div",
            { id: "dy-muse-messages-image-cover" },
            stage,
            confirm
          ),
        ]
      : [])
  );
  return { close, confirm, picture, root, stage };
};

/** Build the whole chat. Nothing is on the page yet. */
export const createMuseView = (settings: MuseSettings, nonce?: string) => {
  const { isImageSearchOn, isNewLayout, theme } = settings;
  const picker = element("input", {
    accept: pictureTypes,
    class: "dy-muse-search-by-image-input new-layout",
    type: "file",
  });
  picker.style.display = "none";
  const welcome = isNewLayout
    ? createGridScreen(settings, picker)
    : createPlainScreen(settings, picker);

  const restart = pressable(
    "dy-muse-header-restart-btn dy-muse-hidden",
    "Start Again",
    drawIcon("restart"),
    element(
      "label",
      { class: "dy-muse-header-restart-btn-text" },
      isNewLayout ? null : "Start Again"
    )
  );
  const chatClose = closeButton();
  const header = createHeader(settings, restart, chatClose);
  const crop = createCropScreen(isImageSearchOn);
  const messageList = element("ul", {
    "aria-live": "polite",
    class: "dy-muse-message-list",
  });
  const messages = box("dy-muse-messages", messageList);
  const composer = createComposer(settings, { isChat: true });
  const chatScreen = element(
    "div",
    { class: "dy-muse-hidden", id: "dy-chat-screen" },
    box("dy-muse-header", header.picture, header.title, header.buttons),
    crop.root,
    messages,
    box(
      "dy-muse-footer",
      ...(isNewLayout
        ? [box("dy-muse-message-wrapper", composer.root, composer.counter)]
        : [composer.root, composer.counter])
    )
  );

  const overlay = element("div", {
    class: "dy-muse-hidden",
    id: "dy-muse-chat-overlay",
  });
  const panel = element(
    "div",
    {
      "aria-labelledby": "dy-muse-chat-title",
      "aria-modal": "true",
      id: "dy-muse-chat-wrapper",
      role: "dialog",
    },
    welcome.root,
    chatScreen
  );
  const quickClose = pressable("iframe-close", "Close", drawIcon("close"));
  const quickBack = pressable("iframe-go-back", "Back", drawIcon("back"));
  const quickView = element(
    "div",
    { id: "quick-view-container" },
    quickClose,
    quickBack
  );
  const quickOverlay = element(
    "div",
    { class: "dy-muse-hidden", id: "quick-view-overlay" },
    quickView
  );
  for (const target of [panel, quickView]) {
    for (const [name, value] of theme) {
      target.style.setProperty(name, value);
    }
  }
  const style = createStyle(museStyle(isNewLayout), nonce);
  style.id = "dy-muse-style";
  return {
    chatScreen,
    closeButtons: [welcome.close, chatClose],
    composers: [...welcome.composers, composer],
    crop,
    messageList,
    messages,
    overlay,
    panel,
    picker,
    quickBack,
    quickClose,
    quickOverlay,
    quickView,
    restart,
    root: element("div", {}, overlay, panel, quickOverlay),
    style,
    welcome,
  };
};
export type MuseView = ReturnType<typeof createMuseView>;
