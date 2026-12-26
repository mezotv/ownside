import type { Fields } from "@ownside/core/values";

import { anonymizeText } from "./anonymize.js";
import { closest, parentOf, textOfElement } from "./dom.js";
import {
  attributesOf,
  hiddenAttributes,
  isIgnoredAttribute,
} from "./element-attributes.js";
import type { ElementAttribute } from "./element-attributes.js";
import type { Engine } from "./engine.js";
import { shorten } from "./limits.js";

const longestPath = 1024;
const longestNodes = 2048;
const longestText = 64;
const mask = "****";
const ignoreMarks = ["heap-ignore", "data-cs-encrypt"];
const redactMarks = ["data-heap-redact-text", "data-cs-mask"];
/** What a visitor writes here is a draft and not a text of the page. */
const editable = '[contenteditable]:not([contenteditable="false" i])';
const selectorOf = (names: readonly string[]) =>
  names.map((name) => `[${name}]`).join(",");

export interface PathNode {
  all: ElementAttribute[];
  attributes: ElementAttribute[];
  classes: string[];
  hidden: string[];
  id: string | null;
  tagName: string;
}
const classText = (element: Element) =>
  (element.getAttribute("class") ?? "").trim();
const clean = (text: string) => text.replaceAll(/[[\];|\n]/gu, "");

/** Whether the page asked Heap not to look at this part of the page. */
export const isIgnored = (engine: Engine, element: Element) =>
  engine.contentsquare.isEncrypted(element) ||
  closest(element, (item) =>
    ignoreMarks.some((name) => item.hasAttribute(name))
  ) !== null;

const describe = (engine: Engine, element: Element): PathNode => {
  const all = attributesOf(element);
  const hidden = hiddenAttributes(engine, element);
  const classes = classText(element);
  const id = element.getAttribute("id");
  return {
    all,
    attributes: all,
    classes: classes ? classes.split(/\s+/u).map(clean) : [],
    hidden,
    id: id ? clean(id) : null,
    tagName: element.tagName.toLowerCase(),
  };
};
/** The element and its ancestors, from the inside out. */
const pathFrom = (engine: Engine, start: Element) => {
  const nodes: PathNode[] = [];
  let element: Element | null = start;
  while (element && element.tagName !== "HTML") {
    nodes.push(describe(engine, element));
    element = parentOf(element);
  }
  const isBodyOnly = nodes.length === 1;
  // Attributes that one element hides stay hidden in the elements inside it.
  const names = new Set<string>();
  for (const node of nodes.toReversed()) {
    for (const name of node.hidden) {
      names.add(name);
    }
    node.attributes = node.all.filter(
      ({ name }) => !isIgnoredAttribute(name) && !names.has(name)
    );
  }
  return isBodyOnly ? nodes : nodes.filter(({ tagName }) => tagName !== "body");
};
/** Heap's text form of a path. Details are dropped when it becomes too long. */
const pathText = (nodes: readonly PathNode[]) => {
  let result = "";
  for (const { attributes, classes, id, tagName } of nodes) {
    const room = longestPath - result.length - 1;
    const tag = `@${tagName};`;
    const name = id ? `#${id};` : "";
    const groups =
      classes.length > 0 ? `.${classes.toSorted().join(";.")};` : "";
    const details = attributes
      .map((attribute) => `[${attribute.name}=${attribute.value}]`)
      .toSorted()
      .join(";");
    const short = tag + name + groups;
    const options = [
      details ? `${short}${details};` : short,
      short,
      tag + name,
      tag,
    ];
    const fitting = options.find((option) => option.length <= room);
    if (fitting === undefined) {
      break;
    }
    result = `${fitting}|${result}`;
  }
  return result;
};

const shownText = (engine: Engine, element: Element) => {
  const { contentsquare } = engine;
  const isHidden = closest(element, (item) =>
    redactMarks.some((name) => item.hasAttribute(name))
  );
  if (isHidden || contentsquare.isSensitive(element)) {
    return mask;
  }
  const secrets = [
    ...element.querySelectorAll(selectorOf(ignoreMarks)),
    ...element.querySelectorAll(selectorOf(redactMarks)),
    ...element.querySelectorAll(editable),
  ]
    .map((item) => textOfElement(item).trim())
    .filter(Boolean)
    .toSorted((first, second) => second.length - first.length);
  let text = textOfElement(element);
  for (const secret of secrets) {
    text = text.replaceAll(secret, mask);
  }
  return shorten(
    (contentsquare.isHost ? anonymizeText(text) : text).trim(),
    longestText
  );
};
const targetText = (engine: Engine, element: Element, type: string) => {
  const isPrivate =
    engine.settings.privacy?.disableTextCapture ||
    type === "change" ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    element.tagName === "TEXTAREA";
  return isPrivate ? "" : shownText(engine, element);
};
/** The address of the nearest link, unless the page hides it. */
const linkAddress = (nodes: readonly PathNode[]) => {
  const link = nodes.findIndex(({ all }) =>
    all.some(({ name }) => name === "href")
  );
  const hider = nodes.findIndex(({ hidden }) => hidden.includes("href"));
  if (link === -1 || (hider !== -1 && hider < link)) {
    return;
  }
  return hider === -1
    ? nodes[link]?.all.find(({ name }) => name === "href")?.value
    : mask;
};

/** Describe an element in the two forms that Heap stores. */
export const describePath = (engine: Engine, target: Element, type: string) => {
  const nodes = pathFrom(engine, target);
  const address = linkAddress(nodes);
  const described: Fields[] = [];
  let size = 0;
  for (const [index, node] of nodes.entries()) {
    const { attributes, classes, hidden, id, tagName } = node;
    const entry: Fields = {
      attributes: attributes.map(({ name, value }) => ({ name, value })),
      classes,
      id,
      tagName,
      ...(index === 0 && {
        href: address === undefined ? undefined : shorten(address, 1024),
        targetText: targetText(engine, target, type),
      }),
    };
    size += JSON.stringify({ ...entry, heapRedactedAttributes: hidden }).length;
    if (size > longestNodes) {
      break;
    }
    described.push(entry);
  }
  return { hierarchy: pathText(nodes), nodes: described };
};
