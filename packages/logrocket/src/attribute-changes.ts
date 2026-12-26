import { isTag } from "@ownside/replay/dom";

import type { Assets } from "./assets.js";
import { attributeOf, childrenOf } from "./dom.js";
import type { ImageBudget } from "./image-budget.js";
import type { Items } from "./items.js";
import { isString } from "./items.js";
import { fixedSize, hiddenStyle, maskText, sourcesOf } from "./masking.js";
import type { Masking } from "./masking.js";
import type { Mirror, MirrorEntry } from "./mirror.js";
import { isInlineSized, maskImage, tagOfNode } from "./serialize.js";
import type { Serializer } from "./serialize.js";

interface Changes {
  attributes: Items;
  removed: Set<string>;
}
export type AttributeChanges = Map<number, Changes>;

export const changesOf = (changes: AttributeChanges, id: number) => {
  const known = changes.get(id) ?? { attributes: {}, removed: new Set() };
  changes.set(id, known);
  return known;
};
/** Send an attribute as it is now, or list it as removed. */
export const copyAttribute = (
  element: Element,
  name: string,
  { attributes, removed }: Changes,
  convert: (value: string) => string = String
) => {
  const value = attributeOf(element, name);
  if (value === null) {
    removed.add(name);
  } else {
    attributes[name] = convert(value);
  }
};

interface AttributeOptions {
  assets: Assets;
  images: ImageBudget;
  masking: Masking;
  mirror: Mirror;
  /** The marks that a page puts on public parts are handled together. */
  onPublicMark: (element: Element) => void;
  remove: (entry: MirrorEntry) => void;
  serializer: Serializer;
}

/** Take back the other files that a picture offers for an image that is now masked. */
export const hideSources = (
  image: Node,
  mirror: Mirror,
  all: AttributeChanges
) => {
  for (const source of sourcesOf(image)) {
    const entry = mirror.get(source);
    if (entry) {
      const { attributes, removed } = changesOf(all, entry.id);
      delete attributes.srcset;
      removed.add("srcset");
    }
  }
};
const hideImage = ({ attributes, removed }: Changes) => {
  maskImage(attributes);
  removed.add("srcset");
};
/** Describe changed attributes under the same rules as the first record of a node. */
export const createAttributeReader = ({
  assets,
  images,
  masking,
  mirror,
  onPublicMark,
  remove,
  serializer,
}: AttributeOptions) => {
  const setSourceSet = (
    value: string | null,
    { attributes, removed }: Changes
  ) => {
    if (!value) {
      return;
    }
    if (images.sourceSet(value) === undefined) {
      delete attributes.srcset;
      removed.add("srcset");
    } else {
      attributes.srcset = value;
    }
  };
  /** An element became private: keep its size and drop its content. */
  const block = (
    element: Element,
    entry: MirrorEntry,
    changes: Changes,
    all: AttributeChanges
  ) => {
    const { attributes } = changes;
    entry.isTainted = true;
    entry.taint = masking.taintOf(element);
    attributes.class = masking.blockedClass(
      element,
      attributeOf(element, "class")
    );
    if (entry.taint !== "delete") {
      attributes.style = fixedSize(
        element,
        hiddenStyle(attributeOf(element, "style") ?? "")
      );
    }
    if (isTag(element, "img")) {
      hideImage(changes);
      hideSources(element, mirror, all);
    }
    if (entry.shadow) {
      remove(entry.shadow);
    }
    for (const child of childrenOf(element)) {
      const childEntry = mirror.get(child);
      if (childEntry?.parent === entry) {
        remove(childEntry);
      }
    }
  };
  const readImageSource = (
    image: HTMLImageElement,
    value: string,
    changes: Changes
  ) => {
    const { attributes, removed } = changes;
    if (images.source(value) !== value) {
      attributes.class = masking.blockedClass(
        image,
        attributeOf(image, "class")
      );
      attributes.style = fixedSize(
        image,
        images.css(attributeOf(image, "style") ?? "")
      );
      hideImage(changes);
      return;
    }
    attributes.src = value;
    copyAttribute(image, "class", changes);
    copyAttribute(image, "style", changes, images.css);
    setSourceSet(attributeOf(image, "srcset"), changes);
    if (isInlineSized(image, value)) {
      attributes.style = fixedSize(
        image,
        isString(attributes.style) ? attributes.style : undefined
      );
      removed.delete("style");
    }
    assets.recordAttribute(image, "src");
    serializer.noteAttribute(image, "src", value);
  };
  const readOpen = (
    element: Element,
    name: string,
    value: string,
    changes: Changes
  ) => {
    if (isTag(element, "img") && name === "src") {
      readImageSource(element, value, changes);
      return;
    }
    if (isTag(element, "img") && name === "srcset") {
      setSourceSet(value, changes);
    } else {
      changes.attributes[name] = name === "style" ? images.css(value) : value;
    }
    assets.recordAttribute(element, name);
    serializer.noteAttribute(element, name, value);
  };
  const markBlocked = (
    element: Element,
    name: string,
    value: string | null,
    changes: Changes
  ) => {
    if (isTag(element, "img") && name !== "class") {
      hideImage(changes);
    }
    changes.attributes.class = masking.blockedClass(
      element,
      name === "class" ? value : null
    );
  };
  const readTainted = (
    element: Element,
    name: string,
    value: string,
    changes: Changes
  ) => {
    const tagName = tagOfNode(element);
    if (
      (tagName === "input" && name === "value") ||
      (name.startsWith("data-") && !masking.isPrivateName(name))
    ) {
      changes.attributes[name] = maskText(value, mirror.get(element)?.taint);
    } else if (name === "class" || masking.isPrivateName(name)) {
      markBlocked(element, name, value, changes);
    } else if (name === "style") {
      changes.attributes.style = fixedSize(element, hiddenStyle(value));
    } else if (tagName === "img" && (name === "src" || name === "srcset")) {
      assets.recordAttribute(element, name);
    } else {
      readOpen(element, name, value, changes);
    }
  };
  return (
    { attributeName, oldValue, target }: MutationRecord,
    all: AttributeChanges
  ) => {
    const name = attributeName ?? "";
    const entry = mirror.get(target);
    // SAFETY: Attribute records always name an element.
    const element = target as Element;
    const tagName = tagOfNode(element);
    if (!entry || masking.isLeftOut(name, tagName)) {
      return;
    }
    const changes = changesOf(all, entry.id);
    if (masking.isBlocked(element) && !entry.isTainted) {
      block(element, entry, changes, all);
    }
    const value = attributeOf(element, name);
    if (value === null) {
      if (
        entry.isTainted &&
        (name === "class" || masking.isPrivateName(name))
      ) {
        markBlocked(element, name, null, changes);
        return;
      }
      if (name === "data-public") {
        onPublicMark(element);
      }
      changes.removed.add(name);
      return;
    }
    if (
      masking.isRevealing(name, tagName, entry.isTainted, value) ||
      (name === "srcset" && masking.hidesSource(element, entry.isPublic)) ||
      value === oldValue
    ) {
      return;
    }
    if (name === "data-public") {
      onPublicMark(element);
    }
    const address = masking.addressOf(name, tagName, value);
    if (entry.isTainted) {
      readTainted(element, name, address, changes);
    } else {
      readOpen(element, name, address, changes);
    }
  };
};
