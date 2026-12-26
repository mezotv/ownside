import { element } from "./dom.js";
import { tokenizeMarkdown, tokenizeText } from "./tokens.js";
import type { Token } from "./tokens.js";
import { safeLink, safeMedia } from "./urls.js";

export type RichContent =
  | { type: "text" | "markdown"; value: string }
  | { type: "html"; value: string; images?: boolean };

const anchor = (href: string) =>
  element("a", {
    href,
    rel: "noopener noreferrer nofollow",
    target: "_blank",
  });

const renderToken = (token: Token): Node => {
  switch (token.type) {
    case "break": {
      return element("br");
    }
    case "link": {
      const node = anchor(token.href);
      node.textContent = token.text;
      return node;
    }
    case "strong": {
      return element("strong", {}, token.text);
    }
    case "emphasis": {
      return element("em", {}, token.text);
    }
    case "code": {
      return element("code", {}, token.text);
    }
    default: {
      return document.createTextNode(token.text);
    }
  }
};

const kept = new Map<string, keyof HTMLElementTagNameMap>(
  (
    [
      "b",
      "blockquote",
      "br",
      "code",
      "del",
      "div",
      "em",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "i",
      "li",
      "ol",
      "p",
      "pre",
      "s",
      "small",
      "span",
      "strong",
      "sub",
      "sup",
      "table",
      "tbody",
      "td",
      "th",
      "thead",
      "tr",
      "u",
      "ul",
    ] as const
  ).map((tag) => [tag, tag])
);
const dropped = new Set([
  "base",
  "button",
  "embed",
  "form",
  "iframe",
  "input",
  "link",
  "math",
  "meta",
  "noscript",
  "object",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea",
  "title",
]);
const depthLimit = 40;

const copyNode = (
  source: Node,
  images: boolean,
  depth: number
): Node | null => {
  if (source instanceof Text) {
    return document.createTextNode(source.data);
  }
  if (!(source instanceof Element) || depth > depthLimit) {
    return null;
  }
  const name = source.localName;
  if (dropped.has(name)) {
    return null;
  }
  let target: DocumentFragment | HTMLElement =
    document.createDocumentFragment();
  const tag = kept.get(name);
  if (tag) {
    target = element(tag);
  } else if (name === "a") {
    const href = safeLink(source.getAttribute("href") ?? "");
    if (href) {
      const link = anchor(href);
      const title = source.getAttribute("title");
      if (title) {
        link.title = title;
      }
      target = link;
    }
  } else if (name === "img") {
    const src = images && safeMedia(source.getAttribute("src") ?? "");
    const alt = source.getAttribute("alt") ?? "";
    return src
      ? element("img", { alt, loading: "lazy", src })
      : document.createTextNode(alt);
  }
  for (const child of source.childNodes) {
    const copy = copyNode(child, images, depth + 1);
    if (copy) {
      target.append(copy);
    }
  }
  return target;
};

/**
 * Rebuild untrusted HTML from an allowlist. The parser document is inert, and
 * no attribute, style, script, form or embedded frame survives the copy.
 */
export const sanitizeHtml = (value: string, images = false) => {
  const parsed = new DOMParser().parseFromString(value, "text/html");
  const fragment = document.createDocumentFragment();
  for (const child of parsed.body.childNodes) {
    const copy = copyNode(child, images, 0);
    if (copy) {
      fragment.append(copy);
    }
  }
  return fragment;
};

export const renderContent = (content: RichContent) => {
  if (content.type === "html") {
    return sanitizeHtml(content.value, content.images);
  }
  const fragment = document.createDocumentFragment();
  const tokens =
    content.type === "markdown"
      ? tokenizeMarkdown(content.value)
      : tokenizeText(content.value);
  fragment.append(...tokens.map(renderToken));
  return fragment;
};
