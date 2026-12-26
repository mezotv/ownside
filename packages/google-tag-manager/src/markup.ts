import type { ReadVariable } from "./parameters.js";
import { givenText, textOf } from "./values.js";

const reference = /\{\{(?<name>[^{}]+)\}\}/gu;

/** The markup of a tag, parsed in a document that loads and runs nothing. */
export interface Markup {
  content: DocumentFragment;
  /** Whether it brings code of any kind. */
  hasCode: boolean;
}

/**
 * Fields of a form hide its properties when they have the same name, such as
 * `<input name="attributes">`. The getters of the prototype always tell the truth.
 */
const readOf = <Name extends "attributes" | "localName">(
  element: Element,
  name: Name
): Element[Name] =>
  // The getter of the prototype is the only read that a field cannot replace.
  // oxlint-disable-next-line anti-slop/no-reflect-get
  Reflect.get(Element.prototype, name, element);
const attributesOf = (element: Element) => readOf(element, "attributes");
const nameOf = (element: Element) => readOf(element, "localName").toLowerCase();

/** Every element and text, also inside of nested templates. */
const nodesOf = (content: DocumentFragment): Node[] => {
  const nodes: Node[] = [];
  const walker = document.createTreeWalker(
    content,
    NodeFilter.SHOW_ELEMENT + NodeFilter.SHOW_TEXT
  );
  while (walker.nextNode()) {
    const { currentNode: node } = walker;
    nodes.push(node);
    if (node instanceof HTMLTemplateElement) {
      nodes.push(...nodesOf(node.content));
    }
  }
  return nodes;
};

const addressNames = new Set([
  "action",
  "data",
  "formaction",
  "href",
  "src",
  "xlink:href",
]);
/** These show what they load and never run it as a document. */
const mediaNames = new Set([
  "audio",
  "feimage",
  "image",
  "img",
  "input",
  "source",
  "track",
  "video",
]);
/** The address stands somewhere inside of the values of these. */
const nestingNames = new Set(["animate", "meta", "set"]);

const isCode = (element: string, { name, value }: Attr) => {
  const attribute = name.toLowerCase();
  if (attribute.startsWith("on") || attribute === "srcdoc") {
    return true;
  }
  // Browsers skip spaces and control characters in a scheme and in front of it.
  const address = value.replaceAll(/[^!-\uFFFF]/gu, "");
  if (nestingNames.has(element)) {
    return /(?:^|[;=,'"])(?:data|javascript|vbscript):/iu.test(address);
  }
  return (
    /^(?:javascript|vbscript):/iu.test(address) ||
    (addressNames.has(attribute) &&
      !mediaNames.has(element) &&
      /^data:/iu.test(address))
  );
};

/** Parse the markup of a tag and look for code in what the browser made of it. */
export const parseMarkup = (markup: string): Markup => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  const { content } = template;
  const hasCode = nodesOf(content).some((node) => {
    if (!(node instanceof Element)) {
      return false;
    }
    const element = nameOf(node);
    return (
      element === "script" ||
      [...attributesOf(node)].some((attribute) => isCode(element, attribute))
    );
  });
  // A page that runs scripts shows and loads nothing of these.
  for (const element of content.querySelectorAll("noscript")) {
    element.replaceChildren();
  }
  return { content, hasCode };
};

const inQuery = /[?&][^\s"'<>]*$/u;
/** Values stand between the text of the author and must not become markup. */
const fillText = (text: string, read: ReadVariable) =>
  text.replaceAll(reference, (_match, name: string, offset: number) =>
    inQuery.test(text.slice(0, offset))
      ? encodeURIComponent(textOf(read(name)))
      : givenText(read(name))
  );
const fillAttributes = (element: Element, read: ReadVariable) => {
  const attributes = attributesOf(element);
  const open = [...attributes].filter(({ value }) => value.includes("{{"));
  for (const attribute of open) {
    attribute.value = fillText(attribute.value, read);
    if (isCode(nameOf(element), attribute)) {
      attributes.removeNamedItemNS(attribute.namespaceURI, attribute.localName);
    }
  }
};

/** Copy the checked nodes of a tag, with the variables filled in. */
export const buildMarkup = ({ content }: Markup, read: ReadVariable) => {
  // The copy stays in the document of the template, where nothing loads yet.
  // SAFETY: A clone is of the same type as the node it was made from.
  const copy = content.cloneNode(true) as DocumentFragment;
  for (const node of nodesOf(copy)) {
    if (node instanceof Element) {
      fillAttributes(node, read);
    } else if (node.textContent?.includes("{{")) {
      node.textContent = node.textContent.replaceAll(
        reference,
        (_match, name: string) => givenText(read(name))
      );
    }
  }
  return document.importNode(copy, true);
};
