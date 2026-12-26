import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import {
  isRecord,
  isText,
  listOf,
  numberOf,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties } from "./values.js";

const deepest = 20;
const anchor = (href: string, ...children: Child[]) =>
  element(
    "a",
    {
      href,
      referrerpolicy: "no-referrer",
      rel: "noopener noreferrer",
      target: "_blank",
    },
    ...children
  );
/** Accept web, mail and phone addresses, and paths of this site. */
const addressOf = (value: string | undefined) =>
  value && !value.trim().startsWith("//") ? safeLink(value) : undefined;

const markTags = new Map([
  ["bold", "strong"],
  ["code", "code"],
  ["italic", "em"],
  ["strike", "s"],
  ["underline", "u"],
] as const);
const blockTags = new Map([
  ["blockquote", "blockquote"],
  ["bulletList", "ul"],
  ["listItem", "li"],
  ["orderedList", "ol"],
] as const);
const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

const renderText = (text: string, marks: readonly Properties[]) => {
  let node: Child = text;
  for (const { attrs, type } of marks) {
    const tag = [...markTags].find(([name]) => name === type)?.[1];
    if (tag) {
      node = element(tag, {}, node);
    } else if (type === "link") {
      const href = addressOf(textOf(recordOf(attrs).href));
      node = href ? anchor(href, node) : node;
    }
  }
  return node;
};
const renderImage = ({ alt, src }: Properties) => {
  const address = addressOf(textOf(src));
  return address
    ? element("img", { alt: textOf(alt) ?? "", loading: "lazy", src: address })
    : undefined;
};
const renderNode = (node: Properties, depth: number): Child => {
  if (depth > deepest) {
    return;
  }
  if (node.type === "text" && isText(node.text)) {
    return renderText(node.text, listOf(node.marks).map(recordOf));
  }
  const attributes = recordOf(node.attrs);
  const inner = listOf(node.content).map(recordOf);
  const children = inner.map((child) => renderNode(child, depth + 1));
  const block = [...blockTags].find(([name]) => name === node.type)?.[1];
  if (block) {
    return element(block, {}, ...children);
  }
  switch (node.type) {
    case "paragraph": {
      return element("p", {}, ...(inner.length ? children : [element("br")]));
    }
    case "hardBreak": {
      return element("br");
    }
    case "codeBlock": {
      return element(
        "pre",
        {},
        element("code", {}, textOf(inner[0]?.text) ?? "")
      );
    }
    case "image": {
      return renderImage(attributes);
    }
    case "heading": {
      const level = Math.min(Math.max(numberOf(attributes.level) ?? 1, 1), 6);
      return element(headings[Math.trunc(level) - 1] ?? "h1", {}, ...children);
    }
    case "horizontalRule": {
      return element("hr");
    }
    default: {
      return children.length ? element("span", {}, ...children) : undefined;
    }
  }
};

const greetingLink =
  /(?<mark>[!\\])?\[(?<label>[^\]\n]+)\]\((?<target>[^()\s]+)\)/gu;
/** The project's greeting supports links and nothing else. */
const renderLinks = (text: string) => {
  const parts: Child[] = [];
  let offset = 0;
  for (const match of text.matchAll(greetingLink)) {
    const { label = "", mark, target } = match.groups ?? {};
    const href = mark || label.includes("[") ? undefined : addressOf(target);
    const plain = mark === "\\" ? match[0].slice(1) : match[0];
    parts.push(
      text.slice(offset, match.index),
      href ? anchor(href, label) : plain
    );
    offset = match.index + match[0].length;
  }
  return [...parts, text.slice(offset)];
};
const renderLines = (text: string, links: boolean) =>
  text
    .split("\n")
    .flatMap((line, index) => [
      index > 0 ? element("br") : undefined,
      ...(links ? renderLinks(line) : [line]),
    ]);

/** Build a message from text, or from the document that PostHog's editor saved. */
export const messageContent = ({
  content,
  id,
  rich_content: rich,
}: Properties): Child[] => {
  if (isRecord(rich) && rich.type === "doc" && Array.isArray(rich.content)) {
    const nodes = rich.content.map((node) => renderNode(recordOf(node), 1));
    if (nodes.some(Boolean)) {
      return nodes;
    }
  }
  return renderLines(textOf(content) ?? "", id === "greeting");
};
