import { memberOf } from "@ownside/core/forms";
import { isTag } from "@ownside/replay/dom";

import type { Assets } from "./assets.js";
import { createAttributeReader } from "./attribute-changes.js";
import type { AttributeChanges } from "./attribute-changes.js";
import { isElement, parentOf, previousOf } from "./dom.js";
import type { ImageBudget } from "./image-budget.js";
import type { Items } from "./items.js";
import { isMaskableText, isText, maskText, textSize } from "./masking.js";
import type { Masking } from "./masking.js";
import type { Mirror, MirrorEntry } from "./mirror.js";
import { applyPublicMark } from "./public-marks.js";
import type { SerializeHooks, Serializer } from "./serialize.js";

interface MutationOptions {
  assets: Assets;
  hooks: SerializeHooks;
  images: ImageBudget;
  masking: Masking;
  mirror: Mirror;
  onAdded: (node: Node) => void;
  serializer: Serializer;
}
export interface TreeChanges {
  addedOrMoved: Items[];
  attributes: Items[];
  removed: Items[];
  text: Items[];
}

const inOrder = <Value>(changes: ReadonlyMap<number, Value>) =>
  [...changes].toSorted(([first], [second]) => first - second);
const describeAttributes = (changes: AttributeChanges) =>
  inOrder(changes)
    .filter(
      ([, { attributes, removed }]) =>
        removed.size > 0 || Object.keys(attributes).length > 0
    )
    .map(([nodeId, { attributes, removed }]) => ({
      attributes,
      nodeId,
      removedAttributes: [...removed],
    }));
/** Changes of the space around a text are not recorded. */
const isRelevant = ({ oldValue, target, type }: MutationRecord) =>
  type !== "characterData" ||
  !isText(target) ||
  target.data.trim() !== (oldValue ?? "").trim();

/** Compare the document with the recorded tree, for the parts that changed. */
export const createMutationReader = ({
  assets,
  hooks,
  images,
  masking,
  mirror,
  onAdded,
  serializer,
}: MutationOptions) => {
  let addedOrMoved: Items[] = [];
  let removed: Items[] = [];
  let publicMarks: Element[] = [];
  const remove = (entry: MirrorEntry) => {
    const { id } = entry;
    removed.push({ isRemoved: true, nodeId: id });
    addedOrMoved.push({ isRemoved: true, nodeData: { id } });
    mirror.remove(entry);
  };
  const insert = (node: Node) => {
    const parent = mirror.get(parentOf(node));
    const described = parent && serializer.serialize(node, hooks, false);
    if (!parent || !described) {
      return;
    }
    const next = mirror.get(memberOf(node, "nextSibling"));
    mirror.insert(parent, described.entry, next);
    addedOrMoved.push({
      nextSiblingId: next?.id,
      nodeData: described.data,
      parentNodeId: parent.id,
    });
    onAdded(node);
  };
  const readAttribute = createAttributeReader({
    assets,
    images,
    masking,
    mirror,
    onPublicMark: (element) => publicMarks.push(element),
    remove,
    serializer,
  });
  const readText = (
    { oldValue, target }: MutationRecord,
    entry: MirrorEntry,
    texts: Map<number, Items>
  ) => {
    const text = target.textContent ?? "";
    if (text === oldValue) {
      return;
    }
    let boundingRect: Items | undefined;
    if (
      masking.masksText &&
      !entry.isTainted &&
      !entry.isPublic &&
      isMaskableText(target)
    ) {
      entry.isTainted = true;
      entry.taint = masking.taintOf(target);
      boundingRect = textSize(target);
    }
    const parent = parentOf(target);
    const field =
      parent && isTag(parent, "textarea") ? mirror.get(parent) : undefined;
    let textContent = text;
    if (field?.isTainted) {
      textContent = maskText(text, field.taint);
    } else if (entry.isTainted) {
      textContent = maskText(text, entry.taint);
    } else if (parent && isTag(parent, "style")) {
      textContent = images.css(text);
    }
    texts.set(entry.id, { boundingRect, textContent });
  };
  /** Compare the children of a node from the last one to the first. */
  const compareChildren = (target: Node) => {
    const parent = mirror.get(target);
    if (!parent) {
      return;
    }
    const steps: (() => void)[] = [];
    let known = parent.last;
    let child = memberOf(target, "lastChild");
    while (known && child) {
      const entry = mirror.get(child);
      const current = known;
      if (!entry) {
        const added = child;
        steps.push(() => insert(added));
        child = previousOf(child);
      } else if (entry === known) {
        known = known.previous;
        child = previousOf(child);
      } else {
        steps.push(() => remove(current));
        known = known.previous;
      }
    }
    for (; known; known = known.previous) {
      const current = known;
      steps.push(() => remove(current));
    }
    for (; child; child = previousOf(child)) {
      const added = child;
      steps.push(() => insert(added));
    }
    for (const step of steps) {
      step();
    }
  };
  return (records: readonly MutationRecord[]): TreeChanges | undefined => {
    addedOrMoved = [];
    removed = [];
    publicMarks = [];
    const texts = new Map<number, Items>();
    const attributes: AttributeChanges = new Map();
    const parents = new Set<Node>();
    for (const record of records) {
      const { removedNodes, target, type } = record;
      const entry = mirror.get(target);
      if (!entry || !isRelevant(record)) {
        continue;
      }
      if (type === "characterData") {
        readText(record, entry, texts);
      } else if (type === "attributes" && isElement(target)) {
        readAttribute(record, attributes);
      } else {
        for (const node of removedNodes) {
          const child = mirror.get(node);
          if (child?.parent === entry) {
            remove(child);
          }
        }
        parents.add(target);
      }
    }
    for (const parent of parents) {
      compareChildren(parent);
    }
    const publicImages: AttributeChanges = new Map();
    for (const element of publicMarks) {
      applyPublicMark(element, {
        images: publicImages,
        masking,
        mirror,
        texts,
      });
    }
    const changes = {
      addedOrMoved,
      attributes: [
        ...describeAttributes(attributes),
        ...describeAttributes(publicImages),
      ],
      removed,
      text: inOrder(texts).map(([nodeId, text]) => ({ nodeId, ...text })),
    };
    return Object.values(changes).some(({ length }) => length > 0)
      ? changes
      : undefined;
  };
};
