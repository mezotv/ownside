import { memberOf } from "@ownside/core/forms";
import { isDocument, isShadowRoot, isTag } from "@ownside/replay/dom";

import type { Animations } from "./animations.js";
import type { Assets } from "./assets.js";
import type { Cacheable } from "./cacheable.js";
import type { CustomStates } from "./custom-states.js";
import {
  attributeOf,
  boxOf,
  childrenOf,
  isElement,
  nameOf,
  parentOf,
  shadowOf,
} from "./dom.js";
import type { ImageBudget } from "./image-budget.js";
import { isInlineImage } from "./image-budget.js";
import { blankImage } from "./images.js";
import type { Item, Items } from "./items.js";
import { isString } from "./items.js";
import {
  fixedSize,
  hiddenStyle,
  isPublic,
  isText,
  maskText,
  textSize,
} from "./masking.js";
import type { Masking } from "./masking.js";
import type { Mirror, MirrorEntry } from "./mirror.js";

/** These keep their children when they are masked, because the children give their size. */
const fieldParents = new Set(["optgroup", "option", "select", "textarea"]);
const linkNames = ["xlink:href", "href"];
export const statesAttribute = "data-lr-custom-states";
export const tagOfNode = (node: Node | null | undefined) =>
  node && isElement(node) ? nameOf(node).toLowerCase() : "";

const hasSize = (element: Element) => {
  const { height, width } = boxOf(element);
  return height > 0 && width > 0;
};
export const isInlineSized = (element: Element, source: string) =>
  source.startsWith("data:") && source !== blankImage && hasSize(element);

interface SerializerOptions {
  animations: Animations | undefined;
  assets: Assets;
  baseHref: string;
  cacheable: Cacheable;
  images: ImageBudget;
  masking: Masking;
  mirror: Mirror;
  /** The final size of a masked image is known once it has loaded. */
  onImageLoad: (image: HTMLImageElement) => void;
  states: CustomStates | undefined;
}
export interface SerializeHooks {
  /** An element may have a shadow root that is recorded separately. */
  onHost: (element: Element) => void;
  onNode: (node: Node, id: number) => void;
}
interface NodeState {
  isPublic: boolean;
  isTainted: boolean;
  taint: string | undefined;
}

const describeField = (
  element: Element,
  attributes: Items,
  { isTainted, taint }: NodeState
) => {
  const mask = (value: Item) =>
    isTainted && isString(value) ? maskText(value, taint) : value;
  if (
    isTag(element, "input") ||
    isTag(element, "select") ||
    isTag(element, "option")
  ) {
    if (attributes.value) {
      attributes.value = mask(attributes.value);
    }
    const type = attributeOf(element, "type");
    if (isTag(element, "input") && (type === "radio" || type === "checkbox")) {
      attributes.defaultChecked = element.checked;
    } else if (type !== "file" && !isTag(element, "option")) {
      attributes.defaultValue = mask(element.value);
    }
  } else if (isTag(element, "optgroup") && attributes.label) {
    attributes.label = mask(attributes.label);
  }
};
export const maskImage = (attributes: Items) => {
  attributes.src = blankImage;
  delete attributes.srcset;
};
const styleOf = ({ style }: Items) => (isString(style) ? style : undefined);
const hidePictures = (attributes: Items) => {
  const style = styleOf(attributes);
  if (style) {
    attributes.style = hiddenStyle(style);
  }
};
const isStyled = (node: Node) =>
  isTag(node, "style") && node.sheet !== null && !node.sheet.disabled;

/** Describe nodes for the recording and enter them into the mirror. */
export const createSerializer = ({
  animations,
  assets,
  baseHref,
  cacheable,
  images,
  masking,
  mirror,
  onImageLoad,
  states,
}: SerializerOptions) => {
  /** Style sheets whose rules are sent in an event of their own. */
  const separateStyles = new Set<Node>();
  const watchedImages = new WeakSet<Element>();
  let hasAssets = false;

  const noteUse = (name: string, value: string) => {
    if (
      value &&
      !isInlineImage(value) &&
      (!linkNames.includes(name) ||
        (!value.startsWith("#") && !value.startsWith(`${baseHref}#`)))
    ) {
      cacheable.add(value, "SOURCE_USE");
    }
  };
  const describeText = (
    node: Text,
    { isPublic: isOpen, isTainted, taint }: NodeState
  ) => {
    const parent = node.parentElement;
    const parentName = parent?.nodeName ?? "";
    let textContent = isTainted ? maskText(node.data, taint) : node.data;
    if (
      parent &&
      (parentName === "TEXTAREA" || parentName === "OPTION") &&
      mirror.get(parent)?.isTainted
    ) {
      textContent = maskText(node.data, masking.taintOf(parent));
    }
    if (parentName === "SCRIPT") {
      textContent = "";
    } else if (parentName === "STYLE" && parent) {
      textContent = separateStyles.has(parent) ? "" : images.css(textContent);
    }
    const isMasked = !isOpen && masking.isSanitized(node, parentName);
    return {
      textInfo: {
        boundingRect: isMasked ? textSize(node) : undefined,
        isStyleNode: parentName === "STYLE",
        textContent,
      },
    };
  };
  const describeImage = (
    element: Element,
    attributes: Items,
    { isTainted, taint }: NodeState
  ) => {
    const tagName = tagOfNode(element);
    let isBlanked = false;
    if (tagName === "img") {
      if (isString(attributes.src) && attributes.src) {
        const source = images.source(attributes.src);
        isBlanked = source !== attributes.src;
        attributes.src = source;
      }
      if (!isBlanked && isString(attributes.srcset) && attributes.srcset) {
        const kept = images.sourceSet(attributes.srcset);
        if (kept === undefined) {
          delete attributes.srcset;
        }
      }
    }
    const style = styleOf(attributes);
    if (!isTainted && !isBlanked) {
      if (
        tagName === "img" &&
        isString(attributes.src) &&
        isInlineSized(element, attributes.src)
      ) {
        attributes.style = fixedSize(element, style);
      }
      assets.recordNode(element, attributes);
      return;
    }
    attributes.class = masking.blockedClass(
      element,
      isString(attributes.class) ? attributes.class : undefined
    );
    if (isTainted) {
      hidePictures(attributes);
    }
    if (taint !== "delete") {
      attributes.style = fixedSize(element, styleOf(attributes));
    }
    if (isTag(element, "img")) {
      maskImage(attributes);
      if (
        taint !== "delete" &&
        !element.naturalWidth &&
        !watchedImages.has(element)
      ) {
        watchedImages.add(element);
        onImageLoad(element);
      }
    }
  };
  const describeUse = (attributes: Items) => {
    for (const name of linkNames) {
      const value = attributes[name];
      if (!isString(value) || !value) {
        continue;
      }
      if (value.startsWith(`${baseHref}#`)) {
        attributes[name] = value.slice(baseHref.length);
      } else if (!value.startsWith("#") && !isInlineImage(value)) {
        hasAssets = true;
        noteUse(name, value);
        return;
      }
    }
  };
  const noteAssets = (element: Element, attributes: Items) => {
    const { href, rel, src } = attributes;
    const tagName = tagOfNode(element);
    if (tagName === "link" && isString(href) && href && !isInlineImage(href)) {
      if (
        String(rel ?? "")
          .toLowerCase()
          .includes("stylesheet")
      ) {
        hasAssets = true;
        cacheable.add(href, "SOURCE_LINK");
      }
    } else if (
      tagName === "img" &&
      isString(src) &&
      src &&
      !isInlineImage(src)
    ) {
      hasAssets = true;
      cacheable.add(src, "SOURCE_IMG");
    } else if (tagName === "use") {
      describeUse(attributes);
    }
  };
  const describeElement = (element: Element, state: NodeState) => {
    const tagName = tagOfNode(element);
    const attributes: Items = {};
    for (const { name, value } of memberOf(element, "attributes")) {
      if (
        !masking.isLeftOut(name, tagName) &&
        !masking.isRevealing(name, tagName, state.isTainted, value)
      ) {
        attributes[name] = masking.addressOf(name, tagName, value);
      }
    }
    if (masking.hidesSource(element, state.isPublic)) {
      delete attributes.srcset;
    }
    describeField(element, attributes, state);
    const custom = states?.of(element) ?? [];
    if (custom.length > 0) {
      attributes[statesAttribute] = JSON.stringify(custom);
    }
    if (isString(attributes.style)) {
      attributes.style = images.css(attributes.style);
    }
    describeImage(element, attributes, state);
    animations?.track(element);
    noteAssets(element, attributes);
    return { elementInfo: { attributes, childNodes: [], tagName } };
  };
  const describe = (node: Node, state: NodeState): Items => {
    if (isElement(node)) {
      return describeElement(node, state);
    }
    if (isText(node)) {
      return describeText(node, state);
    }
    switch (node.nodeType) {
      case Node.COMMENT_NODE: {
        const text = node.textContent ?? "";
        return {
          commentInfo: {
            textContent: state.isTainted ? "X".repeat(text.length) : text,
          },
        };
      }
      case Node.DOCUMENT_TYPE_NODE: {
        // SAFETY: Only document types have this node type.
        const { name, publicId, systemId } = node as DocumentType;
        return { documentTypeInfo: { name, publicId, systemId } };
      }
      case Node.DOCUMENT_NODE: {
        return { documentInfo: { childNodes: [] } };
      }
      case Node.DOCUMENT_FRAGMENT_NODE: {
        return { documentFragmentInfo: { childNodes: [] } };
      }
      default: {
        return { textInfo: { isStyleNode: false, textContent: "" } };
      }
    }
  };
  const stateOf = (node: Node): NodeState => {
    const parent = isShadowRoot(node) ? node.host : parentOf(node);
    const isOpen = isPublic(node) || (mirror.get(parent)?.isPublic ?? false);
    const parentName = parent && isElement(parent) ? nameOf(parent) : "";
    const isTainted =
      masking.isBlocked(node) ||
      (!isOpen && masking.isSanitized(node, parentName));
    return {
      isPublic: isOpen,
      isTainted,
      taint: isTainted ? masking.taintOf(node) : undefined,
    };
  };
  /** Children of masked elements stay out, except where they give a field its size. */
  const isHiddenByParent = (node: Node, parent: Node | null) => {
    if (!parent || !mirror.get(parent)?.isTainted) {
      return false;
    }
    const parentName = tagOfNode(parent);
    if (parentName === "textarea" || parentName === "option") {
      return isElement(node);
    }
    return parentName === "select" || parentName === "optgroup"
      ? masking.isBlocked(parent)
      : true;
  };
  const walk = (
    node: Node,
    hooks: SerializeHooks,
    isSnapshot: boolean,
    host?: Element
  ): { data: Items; entry: MirrorEntry } | undefined => {
    const known = mirror.get(node);
    if (known && !isSnapshot) {
      return { data: { id: known.id }, entry: known };
    }
    if (isHiddenByParent(node, host ?? parentOf(node))) {
      return;
    }
    const state = stateOf(node);
    const data = describe(node, state);
    const entry = known ?? mirror.create(node, state);
    if (known) {
      mirror.release(entry);
    }
    Object.assign(entry, state);
    data.id = entry.id;
    data.isTainted = state.isTainted;
    const hostEntry = mirror.get(host);
    if (hostEntry) {
      hostEntry.shadow = entry;
      entry.parent = hostEntry;
    }
    if (isStyled(node)) {
      separateStyles.add(node);
    }
    hooks.onNode(node, entry.id);
    if (!state.isTainted || fieldParents.has(tagOfNode(node))) {
      const childNodes: Item[] = [];
      for (const child of childrenOf(node)) {
        const described = walk(child, hooks, isSnapshot);
        if (described) {
          mirror.insert(entry, described.entry);
          childNodes.push(described.data);
          hasAssets ||= isTag(node, "style") && isText(child);
        }
      }
      for (const info of [
        data.documentInfo,
        data.documentFragmentInfo,
        data.elementInfo,
      ]) {
        if (info) {
          Object.assign(info, { childNodes });
        }
      }
    }
    separateStyles.delete(node);
    if (isElement(node) && !state.isTainted && shadowOf(node)) {
      hooks.onHost(node);
    }
    return { data, entry };
  };
  return {
    /** Name the asset that a changed attribute points to. */
    noteAttribute(element: Element, name: string, value: string) {
      if (isInlineImage(value)) {
        return;
      }
      const tagName = tagOfNode(element);
      if (tagName === "link" && name === "href") {
        if (attributeOf(element, "rel")?.toLowerCase().includes("stylesheet")) {
          cacheable.add(value, "SOURCE_LINK");
        }
      } else if (tagName === "img" && name === "src") {
        cacheable.add(value, "SOURCE_IMG");
      } else if (tagName === "use") {
        noteUse(name, value);
      }
    },
    serialize: walk,
    /** Whether assets were added since the last call. */
    takeAssets() {
      const taken = hasAssets;
      hasAssets = false;
      return taken;
    },
  };
};
export type Serializer = ReturnType<typeof createSerializer>;
export const isRoot = (node: Node) => isDocument(node) || isShadowRoot(node);
