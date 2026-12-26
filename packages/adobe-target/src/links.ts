import { isFormToken, memberOf } from "@ownside/core/forms";

import type { Config, LinkDetails } from "./config.js";
import { attributeOf, parentOf } from "./elements.js";

const tidy = (text: string | null | undefined) =>
  text?.replaceAll(/\s+/gu, " ").trim();
const skipped = /^(?:SCRIPT|STYLE|LINK|CANVAS|NOSCRIPT|#COMMENT)$/iu;
const landmarks = /^(?:HEADER|MAIN|FOOTER|NAV)$/iu;

/** What a visitor is writing is not the name of a link. */
const isDraft = (node: Node) =>
  node instanceof HTMLElement && memberOf(node, "isContentEditable");
/** A password or a token of the site must not become a name either. */
const isSecret = (element: Element) =>
  element instanceof HTMLInputElement &&
  (element.type === "password" || isFormToken(element));

/** Collect the readable part of an element and note whether parts were left out. */
const readableNodes = (root: Node) => {
  const nodes: Node[] = [];
  let complete = true;
  const visit = (node: Node) => {
    if (skipped.test(memberOf(node, "nodeName")) || isDraft(node)) {
      complete = false;
      return;
    }
    nodes.push(node);
    for (const child of memberOf(node, "childNodes")) {
      visit(child);
    }
  };
  visit(root);
  return { complete, nodes };
};

const firstAttribute = (elements: Element[], name: string, tag?: string) => {
  for (const element of elements) {
    const value =
      !tag || memberOf(element, "nodeName").toUpperCase() === tag
        ? tidy(attributeOf(element, name))
        : undefined;
    if (value) {
      return value;
    }
  }
};
const linkName = (element: HTMLElement) => {
  // Hidden text is not part of a link's name.
  const visible = tidy(
    memberOf(element, "innerText") || memberOf(element, "textContent")
  );
  const { complete, nodes } = readableNodes(element);
  if (visible && complete) {
    return visible;
  }
  const text = tidy(nodes.map((node) => node.nodeValue ?? "").join(""));
  const elements = nodes.filter((node) => node instanceof Element);
  return (
    text ||
    firstAttribute(elements, "alt") ||
    firstAttribute(elements, "title") ||
    firstAttribute(
      elements.filter((item) => !isSecret(item)),
      "value",
      "INPUT"
    ) ||
    firstAttribute(elements, "src", "IMG") ||
    ""
  );
};

const linkRegion = (element: Element) => {
  let parent = parentOf(element);
  while (parent) {
    const landmark = landmarks.exec(memberOf(parent, "nodeName"))?.[0];
    const name = tidy(memberOf(parent, "id") || landmark);
    if (name) {
      return name;
    }
    parent = parentOf(parent);
  }
  return "BODY";
};

const isAnchor = (
  element: Element
): element is HTMLAnchorElement | HTMLAreaElement =>
  element instanceof HTMLAnchorElement || element instanceof HTMLAreaElement;
const isClickable = (element: HTMLElement) => {
  if (memberOf(element, "onclick")) {
    return true;
  }
  if (isAnchor(element)) {
    return Boolean(element.href);
  }
  if (element instanceof HTMLInputElement) {
    const type = element.getAttribute("type");
    return type === "submit" || (type === "image" && Boolean(element.src));
  }
  return element instanceof HTMLButtonElement && element.type === "submit";
};
const clickableAround = (target: Element) => {
  let node: Element | null = target;
  while (node && memberOf(node, "nodeName") !== "BODY") {
    if (node instanceof HTMLElement && isClickable(node)) {
      return node;
    }
    node = parentOf(node);
  }
};

const withoutQuery = (url: string) =>
  url.replace(/[#?].*$/su, "").toLowerCase();
const matches = (pattern: string, text: string) =>
  // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
  new RegExp(pattern).test(text);
const linkType = (element: HTMLElement, url: string, downloads: string) => {
  const address = withoutQuery(url);
  const saves = isAnchor(element) && Boolean(element.download);
  if (saves || (downloads && matches(downloads, address))) {
    return "download";
  }
  return location.hostname && !address.includes(location.hostname.toLowerCase())
    ? "exit"
    : "other";
};

/** Describe the link or button that a click landed on. */
export const describeLink = (
  clickedElement: Element,
  { downloadLinkQualifier }: Pick<Config, "downloadLinkQualifier">
): LinkDetails | undefined => {
  const element = clickableAround(clickedElement);
  if (!element) {
    return;
  }
  const href = isAnchor(element) ? element.href : "";
  const linkUrl = URL.canParse(href, location.href)
    ? new URL(href, location.href).href
    : location.href;
  return {
    clickedElement,
    linkName: linkName(element),
    linkRegion: linkRegion(element),
    linkType: linkType(element, linkUrl, downloadLinkQualifier),
    linkUrl,
    pageIDType: 0,
    pageName: location.href,
  };
};
