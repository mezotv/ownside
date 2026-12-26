import {
  isDetachedPage,
  isElement,
  isTag,
  surroundingElement,
} from "@ownside/replay/dom";

const sensitiveClasses = [
  "typeahead-dropdown-item",
  "autocomplete-item",
  "lo-sensitive",
  "lo_sensitive",
  "losensitive",
  "loscramble",
  "lo_scramble",
];
const openClasses = ["lo-not-sensitive", "lonotsensitive"];

/** Whether the classes of an element hide or show its text. Undefined inherits. */
const classRule = (element: Element) => {
  const value = element.getAttribute("class")?.toLowerCase();
  if (!value) {
    return;
  }
  if (sensitiveClasses.some((name) => value.includes(name))) {
    return true;
  }
  return openClasses.some((name) => value.includes(name)) ? false : undefined;
};

/**
 * Whether the closest rule hides the text of a node, also a rule around its frame. The
 * rules around a removed frame are out of reach, so its text stays hidden. A removed node
 * follows the rules of its last place, if `places` knows it.
 */
export const isSensitive = (
  start: Node,
  byDefault: boolean,
  places?: WeakMap<Node, Node>
) => {
  let node: Node | null = start;
  while (node) {
    const rule = isElement(node) ? classRule(node) : undefined;
    if (rule !== undefined) {
      return rule;
    }
    if (isDetachedPage(node.parentNode ?? node)) {
      return true;
    }
    const place: Node | undefined = node.parentNode
      ? undefined
      : places?.get(node);
    node = place ?? surroundingElement(node);
  }
  return byDefault;
};

const isEditable = (element: Element) =>
  /^(?:|true|plaintext-only)$/iu.test(
    element.getAttribute("contenteditable")?.trim() ?? "false"
  );
/**
 * Whether a visitor may have written the content around a node: in a text area or in an
 * element that the page made editable. No class shows such text.
 */
export const isWritten = (start: Node | null, places?: WeakMap<Node, Node>) => {
  let node = start;
  while (node) {
    if (
      node.ownerDocument?.designMode === "on" ||
      (isElement(node) && (isTag(node, "textarea") || isEditable(node)))
    ) {
      return true;
    }
    const place: Node | undefined = node.parentNode
      ? undefined
      : places?.get(node);
    node = place ?? surroundingElement(node);
  }
  return false;
};
/** Written text keeps only the lengths of its words, like the value of a field. */
export const hideWritten = (text: string) => text.replaceAll(/\S/gu, "x");

/** Inline event handlers such as `onclick` hold page code, like the text of scripts. */
export const isHandler = (name: string) => /^on/iu.test(name);

/** Passwords, typed text, page code and the source of frames stay out of recordings. */
export const hidesAttribute = (element: Element, name: string) => {
  if (name === "value") {
    return (
      isTag(element, "textarea") ||
      (isTag(element, "input") &&
        !["button", "submit"].includes(element.getAttribute("type") ?? ""))
    );
  }
  return (
    isHandler(name) ||
    (name === "src" && isTag(element, "script")) ||
    (name === "srcdoc" && isTag(element, "iframe"))
  );
};

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const digits = "0123456789";
const pick = (from: string) =>
  from.charAt(Math.floor(Math.random() * from.length));

/** Replace letters, marks and digits of any script at random. Spaces and punctuation stay. */
export const scramble = (text: string) =>
  text.replaceAll(/[\p{L}\p{M}\p{N}_]/gu, (character) => {
    if (/\p{N}/u.test(character)) {
      return pick(digits);
    }
    const letter = pick(letters);
    const isLower =
      character === character.toLowerCase() &&
      character !== character.toUpperCase();
    return isLower ? letter.toLowerCase() : letter;
  });

const emptyPicture =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** Attributes that show or speak a text. */
const textAttributes = [
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "label",
  "placeholder",
  "summary",
  "title",
  "value",
];
/** Hide who a link writes to or calls. Addresses of pages stay. */
export const hideContact = (address: string) =>
  address.replace(
    /^(?<scheme>\s*(?:mailto|sms|tel):)(?<contact>.*)$/isu,
    (_match, scheme: string, contact: string) => scheme + scramble(contact)
  );

/** Attributes that a hidden element is recorded with. */
export const hideAttributes = (
  tag: string,
  attributes: Map<string, string>
) => {
  if (tag === "IMG" && attributes.get("src")) {
    attributes.set("src", emptyPicture);
  }
  if (tag === "IFRAME") {
    if (attributes.get("src")) {
      attributes.set("src", "about:blank");
    }
    attributes.set(
      "srcdoc",
      "<!DOCTYPE html><title>Content not recorded</title>"
    );
  }
  for (const name of textAttributes) {
    const text = attributes.get(name);
    if (text) {
      attributes.set(name, scramble(text));
    }
  }
  const address = attributes.get("href");
  if (address) {
    attributes.set("href", hideContact(address));
  }
};
