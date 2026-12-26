import { replaceCssAddresses } from "@ownside/core/css-addresses";
import { memberOf } from "@ownside/core/forms";
import { isTag } from "@ownside/replay/dom";

import {
  attributeOf,
  boxOf,
  childrenOf,
  classesOf,
  isElement,
  matchesSelector,
  nameOf,
  parentOf,
} from "./dom.js";
import { createFieldPrivacy, isSelector } from "./field-privacy.js";
import type { Settings } from "./options.js";

const lorem =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ";
const cardClasses = ["vcn-card-top", "vcn-card-middle", "vcn-card-bottom"];
const controls = new Set(["INPUT", "OPTGROUP", "OPTION", "SELECT", "TEXTAREA"]);
const untouchedText = new Set(["SCRIPT", "STYLE", "TEXTAREA"]);
/** Attributes whose value is text that people read or hear. */
const descriptive = new Set([
  "alt",
  "aria-braillelabel",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "summary",
  "title",
]);

/** Attributes that can hold a whole document as a `data:` address. Frames are left out. */
const documentNames = new Map([
  ["a", "href"],
  ["area", "href"],
  ["embed", "src"],
  ["frame", "src"],
  ["object", "data"],
]);
/** Attributes that show a picture or a video. An `img` element gets a blank one instead. */
const mediaNames = new Set([
  "background",
  "poster",
  "src",
  "srcset",
  "xlink:href",
]);
const mediaType = /^[\w.+-]+\/[\w.+-]+(?=[,;])/u;
const holdsDocument = (name: string, tagName: string) =>
  // SVG links can name the attribute with a prefix.
  documentNames.get(tagName) === name.slice(name.lastIndexOf(":") + 1);

const matchesAny = (node: Node, selectors: readonly string[]) =>
  isElement(node) &&
  selectors.some((selector) => matchesSelector(node, selector));
const hasInputType = (node: Node, types: readonly string[]) =>
  isTag(node, "input") && types.includes(node.type.toLowerCase());
const isPrivate = (node: Node) =>
  isElement(node) && matchesSelector(node, "[data-private]");
const privateMode = (element: Element) => {
  const mode = attributeOf(element, "data-private");
  return mode && mode !== "true" ? mode.toLowerCase() : "redact";
};

/** Replace text with filler of the same length, or with nothing. */
export const maskText = (text: string, taint: string | undefined) =>
  taint?.toLowerCase() === "lipsum"
    ? lorem.repeat(Math.ceil(text.length / lorem.length)).slice(0, text.length)
    : "";
/** Keep the space that masked content takes. */
export const fixedSize = (element: Element, style?: string | null) => {
  const { height, width } = boxOf(element);
  const size = `width:${width}px !important;height:${height}px !important;`;
  return style ? `${style};${size}` : size;
};
/** The style of masked content, without the pictures in it. */
export const hiddenStyle = (style: string) =>
  replaceCssAddresses(style, () => "");
/** The elements that offer other files for the picture that an image shows. */
export const sourcesOf = (image: Node) => {
  const parent = parentOf(image);
  return parent && isTag(parent, "picture")
    ? [...childrenOf(parent)].filter((child) => isTag(child, "source"))
    : [];
};
export const isText = (node: Node): node is Text =>
  memberOf(node, "nodeType") === Node.TEXT_NODE;
/** The space that text takes, unless it takes none. */
export const textSize = (node: Node) => {
  const range = document.createRange();
  range.selectNode(node);
  const { height, width } = range.getBoundingClientRect();
  return width > 0 && height > 0 ? { height, width } : undefined;
};
export const isPublic = (node: Node) =>
  isElement(node) && matchesSelector(node, "[data-public]");
export const isMaskableText = (node: Node, parentName = "") =>
  isText(node) && /\S/u.test(node.data) && !untouchedText.has(parentName);

/** Decide which parts of the page are recorded without their content. */
export const createMasking = ({
  hiddenAttributes = [],
  hideSelectors = [],
  imageSanitizer,
  inputSanitizer,
  privateAttributeBlocklist = [],
  privateClassNameBlocklist = [],
  recordInputs,
  redactSelectors = [],
  textSanitizer,
}: Settings["dom"]) => {
  const fields = createFieldPrivacy(recordInputs);
  const redacted = [
    ...redactSelectors,
    ...[...cardClasses, ...privateClassNameBlocklist].map(
      (name) => `.${CSS.escape(name)}`
    ),
    ...privateAttributeBlocklist.map((name) => `[${CSS.escape(name)}]`),
  ].filter(isSelector);
  const hidden = hideSelectors.filter(isSelector);
  const isHidden = (node: Node) =>
    isElement(node) &&
    (classesOf(node).contains("_lr-hide") ||
      (nameOf(node).toLowerCase() === "dji-sru" &&
        attributeOf(node, "id") === "dji_sru_define_word") ||
      matchesAny(node, hidden));
  const isBlocked = (node: Node) =>
    isHidden(node) ||
    isPrivate(node) ||
    fields.isPrivate(node) ||
    hasInputType(node, ["hidden", "password"]) ||
    matchesAny(node, redacted);
  const taintOf = (node: Node) => {
    if (isHidden(node)) {
      return "delete";
    }
    if (isElement(node) && isPrivate(node)) {
      return privateMode(node);
    }
    if (matchesAny(node, redacted) || fields.isPrivate(node)) {
      return "redact";
    }
    if (controls.has(nameOf(node)) && inputSanitizer === "lipsum") {
      return inputSanitizer;
    }
    return hasInputType(node, ["hidden", "password"]) || isTag(node, "img")
      ? "redact"
      : undefined;
  };
  const isAnySanitized = Boolean(
    textSanitizer || inputSanitizer || imageSanitizer
  );
  return {
    /** The value to record. No setting masks the text inside of a `data:` document. */
    addressOf(name: string, tagName: string, value: string) {
      if (!holdsDocument(name, tagName) || !URL.canParse(value)) {
        return value;
      }
      const { pathname, protocol } = new URL(value);
      if (protocol !== "data:") {
        return value;
      }
      const type = mediaType.exec(pathname)?.[0].toLowerCase() ?? "";
      const isPicture = type.startsWith("image/") && !type.includes("svg");
      return isPicture && !imageSanitizer ? value : `data:${type}`;
    },
    blockedClass(element: Element, name: string | null | undefined) {
      const isGone =
        isHidden(element) ||
        (isPrivate(element) && privateMode(element) === "delete");
      const block = `_lr_block_${isGone ? "hide" : "blocked"}`;
      return name === null || name === undefined ? block : `${name} ${block}`;
    },
    /** Whether a `source` element would show the picture of a masked image. */
    hidesSource(node: Node, isOpen: boolean) {
      const parent = isTag(node, "source") ? parentOf(node) : null;
      if (!parent || !isTag(parent, "picture")) {
        return false;
      }
      const image = [...childrenOf(parent)].find((child) =>
        isTag(child, "img")
      );
      return (
        (image !== undefined && isBlocked(image)) ||
        (Boolean(imageSanitizer) && !isOpen && !(image && isPublic(image)))
      );
    },
    isBlocked,
    /** Attributes that the recording never contains. */
    isLeftOut: (name: string, tagName: string) =>
      (tagName === "iframe" && (name === "src" || name === "srcdoc")) ||
      (tagName === "dialog" && name === "open") ||
      name.startsWith("ng-reflect-") ||
      hiddenAttributes.includes(name),
    /** The page asked for masking of this attribute's element. */
    isPrivateName: (name: string) =>
      name === "data-private" || privateAttributeBlocklist.includes(name),
    /** Attributes that would reveal masked content. */
    isRevealing: (
      name: string,
      tagName: string,
      isTainted: boolean,
      value: string
    ) =>
      (isTainted &&
        (name === "href" ||
          holdsDocument(name, tagName) ||
          (tagName !== "img" && mediaNames.has(name)))) ||
      ((isTainted || isAnySanitized) &&
        (descriptive.has(name) ||
          // The label of a group is replaced along with the value of a field.
          (name === "label" && tagName !== "optgroup") ||
          (name === "href" && value.toLowerCase().startsWith("mailto:")))),
    /** The general settings mask this node, whatever the page says about it. */
    isSanitized: (node: Node, parentName: string) =>
      (controls.has(nameOf(node)) && Boolean(inputSanitizer)) ||
      (isMaskableText(node, parentName) && Boolean(textSanitizer)) ||
      (isTag(node, "img") && Boolean(imageSanitizer)),
    masksImages: Boolean(imageSanitizer),
    masksText: Boolean(textSanitizer),
    taintOf,
  };
};
export type Masking = ReturnType<typeof createMasking>;
