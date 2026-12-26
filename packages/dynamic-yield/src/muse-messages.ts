import { later } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";
import { accountMarkup } from "@ownside/widget/markup";

import type { MuseSettings, SupportLink } from "./muse-settings.js";
import { setPicture } from "./muse-view.js";
import type { MuseView } from "./muse-view.js";

const fadeDuration = 100;
/** How long the dots show when the next message is not certain. */
export const shortWait = 1000;

const readLink = (link: string) => {
  const address = link.trim();
  if (/^[\d()+\-\s]+$/u.test(address)) {
    return { address: `tel:${address}`, isContact: true };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address)) {
    return { address: `mailto:${address}`, isContact: true };
  }
  const isBare =
    address.startsWith("www.") ||
    (!/^https?:\/\//u.test(address) &&
      /^[\w.-]+\.[a-z]{2,}(?:\/|$)/iu.test(address));
  return { address: isBare ? `https://${address}` : address, isContact: false };
};
const createLink = ({ image, link, name }: SupportLink) => {
  const { address, isContact } = readLink(link);
  const anchor = element(
    "a",
    { class: "link-text", target: isContact ? "_self" : "_blank" },
    name
  );
  // Only these protocols are possible here, or an address of the account's own.
  if (isContact) {
    anchor.href = address;
  } else {
    const url = URL.parse(address, location.href);
    if (url && /^https?:$/u.test(url.protocol)) {
      anchor.href = address;
    }
  }
  const root = element("div", { class: "link-item" });
  if (image) {
    const picture = element("img", { alt: "Icon", class: "link-image" });
    setPicture(picture, image);
    root.append(picture);
  }
  root.append(anchor);
  return root;
};

/** The conversation as the visitor sees it. */
export const createMuseMessages = (
  { messageList }: MuseView,
  { supportLinks, supportText }: MuseSettings,
  signal: AbortSignal
) => {
  let loader: HTMLElement | undefined;
  const stopLoader = () => {
    loader?.remove();
    loader = undefined;
  };
  const add = (side: "left" | "right", ...children: Node[]) => {
    const message = element(
      "li",
      { class: `dy-muse-message-item ${side}` },
      ...children
    );
    messageList.append(message);
    return message;
  };
  return {
    addGallery: (gallery: HTMLElement) => messageList.append(gallery),
    /** A picture that the visitor searches with. */
    addPicture(address: string) {
      const picture = element("img", {
        alt: "",
        class: "dy-muse-message-search-by-image",
      });
      setPicture(picture, address);
      add("right", picture).classList.add("flexbox");
    },
    addQuestion: (text: string) => add("right", document.createTextNode(text)),
    addSupport() {
      add(
        "left",
        element(
          "div",
          { class: "dy-muse-customer-care-response" },
          supportText,
          element(
            "div",
            { class: "link-list" },
            ...supportLinks.map((link) => createLink(link))
          )
        )
      );
    },
    /** Text of the assistant or of the account, which may hold markup. */
    addText: (html: string) => add("left", accountMarkup(html)),
    /** Take all messages away. */
    clear() {
      loader = undefined;
      const old = [...messageList.children];
      for (const message of old) {
        if (message instanceof HTMLElement) {
          message.style.opacity = "0";
          message.style.pointerEvents = "none";
        }
      }
      later(signal, fadeDuration, () => {
        for (const message of old) {
          message.remove();
        }
      });
    },
    isEmpty: () => messageList.children.length === 0,
    scroll: () =>
      messageList.lastElementChild?.scrollIntoView({ behavior: "smooth" }),
    /** Show the moving dots, for a while or until they are stopped. */
    startLoader(duration?: number) {
      if (loader) {
        return;
      }
      const dots = element(
        "li",
        { class: "dy-chat-loader" },
        element(
          "div",
          { class: "dy-muse-dot-flashing" },
          element("div", { class: "dot-flashing" })
        )
      );
      loader = dots;
      messageList.append(dots);
      if (duration) {
        later(signal, duration, () => {
          if (loader === dots) {
            stopLoader();
          }
        });
      }
    },
    stopLoader,
  };
};
export type MuseMessages = ReturnType<typeof createMuseMessages>;
