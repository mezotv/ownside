import { fieldsOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";
import { sanitizeHtml } from "@ownside/widget/rich-text";
import { safeMedia } from "@ownside/widget/urls";

import { drawIcon } from "../icons.js";
import { box, inline, paragraph } from "../parts.js";
import type { Attachment, Message } from "./message.js";
import { isOwn, isPerson } from "./message.js";

const addresses =
  /(?<link>https?:\/\/[^\s<>"]+|www\.[^\s<>"]+\.[^\s<>"]+)|(?<mail>(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+)/giu;
const endings = new Set(".,;:!?)]'\"");
/** A sentence can end right after an address. */
const withoutEnding = (text: string) => {
  let end = text.length;
  while (endings.has(text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(0, end);
};
const isHubPath = (href: string) => /^#kl?-hub(?:\/|$)/u.test(href);

const outside = (href: string, text: string) =>
  element("a", { href, rel: "noopener noreferrer", target: "_blank" }, text);

/** Make the addresses in a plain text usable. */
export const linkify = (text: string): (Node | string)[] => {
  const parts: (Node | string)[] = [];
  let end = 0;
  for (const { 0: found, groups, index } of text.matchAll(addresses)) {
    const address = withoutEnding(found);
    parts.push(text.slice(end, index));
    const link = /^https?:/iu.test(address) ? address : `http://${address}`;
    parts.push(outside(groups?.mail ? `mailto:${address}` : link, address));
    end = index + address.length;
  }
  parts.push(text.slice(end));
  return parts.filter(Boolean);
};

/** Agents can hand over with a text of the merchant, which knows only links. */
const drawHandoff = (text: string) => {
  const parts: Node[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (index > 0) {
      parts.push(element("br", {}));
    }
    let end = 0;
    for (const { 0: found, groups, index: at } of line.matchAll(
      /\[(?<label>[^[\]]+)\]\((?<href>[^\s)]{1,2000})\)/gu
    )) {
      parts.push(
        document.createTextNode(line.slice(end, at)),
        outside(groups?.href ?? "", groups?.label ?? "")
      );
      end = at + found.length;
    }
    parts.push(document.createTextNode(line.slice(end)));
  }
  return parts;
};

const openPicture = (source: string) => {
  const address = safeMedia(source);
  if (address) {
    window.open(address, "_blank", "noopener,noreferrer");
  }
};

/** Show the marks of a message, without anything that could run. */
export const drawRich = (
  html: string,
  onLink?: (link: HTMLAnchorElement) => void
) => {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const own = [...parsed.querySelectorAll("a[href]")].map(
    (node) => node.getAttribute("href") ?? ""
  );
  const node = element("span", { dir: "auto" }, sanitizeHtml(html, true));
  for (const anchor of node.querySelectorAll("a")) {
    const path = own.find(
      (href) =>
        URL.canParse(href, location.href) &&
        new URL(href, location.href).href === anchor.href
    );
    if (path) {
      anchor.setAttribute("href", path);
    }
    if (path && isHubPath(path)) {
      anchor.removeAttribute("target");
      anchor.removeAttribute("rel");
    }
  }
  node.addEventListener("click", ({ target }) => {
    if (target instanceof HTMLImageElement) {
      openPicture(target.src);
    } else if (target instanceof HTMLAnchorElement) {
      onLink?.(target);
    }
  });
  return node;
};

const lookOf = (message: Message) => {
  if (isOwn(message)) {
    return "k-own";
  }
  return isPerson(message) ? "k-other" : "k-plain";
};

export const buildBubble = (message: Message, content: Child[]) =>
  box(`kl-hub-message k-message ${lookOf(message)}`, ...content);

const drawText = (
  message: Message,
  onLink: (link: HTMLAnchorElement) => void
) => {
  const { content, context, isRich } = message;
  if (!isRich) {
    const text = content.replaceAll(/[^\S\n]+/gu, " ").trim();
    return element("span", { dir: "auto" }, ...linkify(text));
  }
  return fieldsOf(context.aiMetadata).isCustomMessageHandoff === true
    ? element("span", { dir: "auto" }, ...drawHandoff(content))
    : drawRich(content, onLink);
};

const drawFile = ({ name, type, url }: Attachment) => {
  if (type.startsWith("image/")) {
    const image = element("img", {
      alt: name,
      class: "kl-hub-img k-shot",
      src: url,
    });
    image.addEventListener("click", () => openPicture(url));
    return image;
  }
  const extension = /\.(?<name>\w+)$/u.exec(name)?.groups?.name;
  return element(
    "a",
    {
      class: "k-document",
      href: url,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    box(
      "kl-hub-document-card k-row k-gap-8",
      extension
        ? inline("tiny", extension.toUpperCase(), { className: "k-extension" })
        : element("span", { class: "k-extension" }, drawIcon("attach", 20)),
      inline("small", name, { className: "k-clip" })
    )
  );
};

/** The text of a message with its files. Pictures come last. */
export const drawMessage = (
  message: Message,
  onLink: (link: HTMLAnchorElement) => void
): Child[] => {
  const { attachments, content } = message;
  const files =
    attachments.length > 0
      ? box(
          `k-files ${isOwn(message) ? "k-own" : ""}`.trim(),
          ...attachments.map(drawFile)
        )
      : undefined;
  const text = content
    ? buildBubble(message, [drawText(message, onLink)])
    : undefined;
  return attachments.some(({ type }) => type.startsWith("image/"))
    ? [text, files]
    : [files, text];
};

/** Says who speaks from here on. */
export const divider = (text: string) =>
  paragraph("small", text, {
    className: "kl-hub-speaker-divider k-secondary k-center",
  });
