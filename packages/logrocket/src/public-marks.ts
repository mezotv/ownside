import { isTag } from "@ownside/replay/dom";

import type { AttributeChanges } from "./attribute-changes.js";
import { changesOf, copyAttribute, hideSources } from "./attribute-changes.js";
import { attributeOf, childrenOf, matchesSelector } from "./dom.js";
import type { Items } from "./items.js";
import {
  fixedSize,
  hiddenStyle,
  isPublic,
  isText,
  textSize,
} from "./masking.js";
import type { Masking } from "./masking.js";
import type { Mirror, MirrorEntry } from "./mirror.js";
import { maskImage } from "./serialize.js";

interface PublicMarks {
  images: AttributeChanges;
  masking: Masking;
  mirror: Mirror;
  texts: Map<number, Items>;
}
type Visit = (node: Node, entry: MirrorEntry) => boolean;

/** Visit recorded nodes from the last child to the first. */
const walk = (root: Node, mirror: Mirror, visit: Visit) => {
  const waiting = [root];
  for (;;) {
    const node = waiting.pop();
    if (!node) {
      return;
    }
    const entry = mirror.get(node);
    if (entry && visit(node, entry)) {
      waiting.push(...childrenOf(node));
    }
  }
};
const cover = (entry: MirrorEntry, taint: string | undefined) => {
  entry.isPublic = false;
  entry.isTainted = true;
  entry.taint = taint;
};
const uncover = (entry: MirrorEntry) => {
  entry.isPublic = true;
  entry.isTainted = false;
  entry.taint = undefined;
};

/** Apply a changed `data-public` attribute to the text and images below it. */
export const applyPublicMark = (
  element: Element,
  { images, masking, mirror, texts }: PublicMarks
) => {
  const isOpen = Boolean(attributeOf(element, "data-public"));
  const run = (
    matches: (node: Node, entry: MirrorEntry) => boolean,
    change: (node: Node, entry: MirrorEntry) => void
  ) => {
    if (!isOpen) {
      const entry = mirror.get(element);
      if (!entry || entry.parent?.isPublic) {
        return;
      }
      entry.isPublic = false;
    }
    walk(element, mirror, (node, entry) => {
      if (matches(node, entry)) {
        change(node, entry);
        return false;
      }
      if (isOpen) {
        const isEntered = !entry.isTainted;
        entry.isPublic ||= isEntered;
        return isEntered;
      }
      if (entry.isPublic && isPublic(node)) {
        return false;
      }
      entry.isPublic = false;
      return true;
    });
  };
  if (masking.masksText) {
    run(isText, (node, entry) => {
      if (isOpen) {
        uncover(entry);
        texts.set(entry.id, { textContent: node.textContent });
      } else {
        texts.set(entry.id, { boundingRect: textSize(node) });
        cover(entry, masking.taintOf(node));
      }
    });
  }
  if (!masking.masksImages) {
    return;
  }
  run(
    (node, { isTainted }) =>
      isTag(node, "img") &&
      (isOpen
        ? isTainted && !masking.isBlocked(node)
        : !matchesSelector(node, "[data-public]")),
    (node, entry) => {
      if (!isTag(node, "img")) {
        return;
      }
      images.delete(entry.id);
      const changes = changesOf(images, entry.id);
      if (isOpen) {
        for (const name of ["src", "srcset"]) {
          const value = attributeOf(node, name);
          if (value !== null) {
            changes.attributes[name] = value;
          }
        }
        copyAttribute(node, "class", changes);
        copyAttribute(node, "style", changes);
        uncover(entry);
      } else {
        changes.attributes.class = masking.blockedClass(
          node,
          attributeOf(node, "class")
        );
        changes.attributes.style = fixedSize(
          node,
          hiddenStyle(attributeOf(node, "style") ?? "")
        );
        hideSources(node, mirror, images);
        maskImage(changes.attributes);
        changes.removed.add("srcset");
        cover(entry, masking.taintOf(node));
      }
    }
  );
};
