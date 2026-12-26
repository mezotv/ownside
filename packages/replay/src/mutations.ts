import { attributeValue } from "./attributes.js";
import {
  isElement,
  isShadowRoot,
  isTag,
  parentElement,
  surroundingElement,
} from "./dom.js";
import { isControl } from "./privacy.js";
import { IncrementalSource } from "./protocol.js";
import type {
  AddedNode,
  Attributes,
  AttributeValue,
  MutationData,
  RemovedNode,
  StyleChanges,
} from "./protocol.js";
import {
  areaText,
  keepsAreaText,
  omitted,
  recordedChildren,
  serializeNode,
  textValue,
} from "./snapshot.js";
import type { Serializer } from "./snapshot.js";
import { styleChanges } from "./style-changes.js";

const watched: MutationObserverInit = {
  attributeOldValue: true,
  attributes: true,
  characterData: true,
  characterDataOldValue: true,
  childList: true,
  subtree: true,
};

type ChangedAttributes = Record<string, AttributeValue | StyleChanges>;

const reverseOrder = (left: Node, right: Node) => {
  const position = left.compareDocumentPosition(right);
  return position % 8 >= Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
};

/** Summarize a batch of records by its net effect on the recorded tree. */
class Batch {
  readonly removedFrom = new Map<Node, Node>();
  readonly added = new Set<Node>();
  readonly texts = new Set<Node>();
  readonly attributes = new Map<Element, Set<string>>();
  readonly styles = new Map<Element, Set<string | null>>();

  constructor(records: MutationRecord[]) {
    for (const record of records) {
      this.#collect(record);
    }
  }

  #collect(record: MutationRecord) {
    const { target } = record;
    if (record.type === "characterData") {
      this.texts.add(target);
    } else if (record.type === "attributes") {
      if (isElement(target) && record.attributeName) {
        const names = this.attributes.get(target) ?? new Set();
        names.add(
          target.getAttributeNodeNS(
            record.attributeNamespace,
            record.attributeName
          )?.name ?? record.attributeName
        );
        this.attributes.set(target, names);
        if (record.attributeName === "style") {
          const styles = this.styles.get(target) ?? new Set();
          this.styles.set(target, styles.add(record.oldValue));
        }
      }
    } else {
      for (const node of record.removedNodes) {
        // Only the first removal describes the tree the viewer still has.
        if (!this.added.has(node) && !this.removedFrom.has(node)) {
          this.removedFrom.set(node, target);
        }
      }
      for (const node of record.addedNodes) {
        this.added.add(node);
      }
      if (isTag(target, "textarea")) {
        this.texts.add(target);
      }
    }
  }

  /** Whether an ancestor at the start of the batch was itself removed. */
  insideRemoval(start: Node) {
    let node: Node | null = start;
    while (node) {
      if (this.removedFrom.has(node)) {
        return true;
      }
      node = isShadowRoot(node) ? node.host : node.parentNode;
    }
    return false;
  }

  insideAddition(start: Node) {
    let node: Node | null = isShadowRoot(start) ? start.host : start.parentNode;
    while (node) {
      if (this.added.has(node)) {
        return true;
      }
      node = isShadowRoot(node) ? node.host : node.parentNode;
    }
    return false;
  }
}

const parentOf = (parent: Node, { mirror }: Serializer) =>
  isShadowRoot(parent)
    ? { id: mirror.id(parent.host), shadow: true }
    : { id: mirror.id(parent), shadow: false };

const describeRemovals = (
  batch: Batch,
  serializer: Serializer,
  onRemoved?: (node: Node) => void
) => {
  const { mirror } = serializer;
  const removes: RemovedNode[] = [];
  const dropped: Node[] = [];
  for (const [node, parent] of batch.removedFrom) {
    if (!mirror.has(node)) {
      continue;
    }
    const { id: parentId, shadow } = parentOf(parent, serializer);
    if (parentId !== -1 && !batch.insideRemoval(parent)) {
      const removal: RemovedNode = { id: mirror.id(node), parentId };
      if (shadow) {
        removal.isShadow = true;
      }
      removes.push(removal);
    }
    dropped.push(node);
  }
  for (const node of dropped) {
    onRemoved?.(node);
    mirror.forget(node);
  }
  return removes;
};

const describeAdditions = (batch: Batch, serializer: Serializer) => {
  const { mirror, options, privacy } = serializer;
  const adds: AddedNode[] = [];
  const emitted = new Set<Node>();
  const nextId = (node: Node) => {
    let next = node.nextSibling;
    while (next && !mirror.has(next)) {
      next = next.nextSibling;
    }
    return next ? mirror.id(next) : null;
  };
  // Emit each node after its parent and its next sibling, so a viewer can
  // insert every node as soon as it reads it.
  const add = (node: Node, masked: boolean) => {
    const parent = node.parentNode;
    const place = parent && parentOf(parent, serializer);
    if (!place || place.id === -1) {
      return;
    }
    const record = serializeNode(node, masked, serializer);
    if (!record) {
      return;
    }
    if (place.shadow) {
      record.isShadow = true;
    }
    emitted.add(node);
    adds.push({ nextId: nextId(node), node: record, parentId: place.id });
    const inside = recordedChildren(node, masked, serializer);
    if (inside) {
      for (const child of [
        ...inside.children.toReversed(),
        ...inside.shadow.toReversed(),
      ]) {
        add(child, inside.masked);
      }
    }
  };
  const roots = [...batch.added]
    .filter((node) => node.isConnected && !batch.insideAddition(node))
    .toSorted(reverseOrder);
  for (const node of roots) {
    const { parentNode } = node;
    if (
      parentNode &&
      !privacy.blockedTree(parentNode) &&
      (keepsAreaText(parentNode, options) || !isTag(parentNode, "textarea"))
    ) {
      add(node, privacy.maskedTextTree(parentNode));
    }
  }
  return { adds, emitted };
};

const changedAttributes = (
  element: Element,
  names: Set<string>,
  { options, privacy }: Serializer,
  styles: Iterable<string | null> = []
) => {
  const values: ChangedAttributes = {};
  if (isControl(element) && names.has("type")) {
    // Re-evaluate the value when a control changes its kind.
    values.value = privacy.input(element.value, element);
  }
  for (const name of names) {
    const raw = element.getAttribute(name);
    if (raw === null) {
      values[name] = null;
    } else if (name === "style" && options.layout === "rrweb-alpha") {
      values.style = styleChanges(element, raw, styles, privacy);
    } else {
      const value = attributeValue(element, name, raw, privacy);
      if (value !== undefined) {
        values[name] = value;
      }
    }
  }
  return values;
};

const describeChanges = (
  batch: Batch,
  emitted: Set<Node>,
  serializer: Serializer
) => {
  const { mirror, options, privacy } = serializer;
  const current = (node: Node) => {
    const parent = surroundingElement(node);
    return (
      mirror.has(node) &&
      node.isConnected &&
      !emitted.has(node) &&
      !omitted(node, options) &&
      !(parent && privacy.blockedTree(parent))
    );
  };
  const attributes = new Map<Element, ChangedAttributes>();
  const texts: MutationData["texts"] = [];
  for (const node of batch.texts) {
    const owner = isTag(node, "textarea") ? node : parentElement(node);
    if (keepsAreaText(owner, options)) {
      if (node !== owner && current(node)) {
        const masked = privacy.maskedTextTree(node);
        texts.push({
          id: mirror.id(node),
          value: areaText(node, owner, masked, privacy),
        });
      }
    } else if (owner && isTag(owner, "textarea")) {
      if (current(owner) && !privacy.blocked(owner)) {
        attributes.set(owner, { value: privacy.input(owner.value, owner) });
      }
    } else if (current(node)) {
      texts.push({
        id: mirror.id(node),
        value: textValue(node, privacy.maskedTextTree(node), privacy),
      });
    }
  }
  for (const [element, names] of batch.attributes) {
    if (current(element) && !privacy.blocked(element)) {
      const values = changedAttributes(
        element,
        names,
        serializer,
        batch.styles.get(element)
      );
      if (Object.keys(values).length) {
        attributes.set(element, { ...attributes.get(element), ...values });
      }
    }
  }
  return {
    attributes: Array.from(attributes, ([element, values]) => ({
      // SAFETY: Only recordings with the early layout contain StyleChanges.
      attributes: values as Attributes,
      id: mirror.id(element),
    })),
    texts,
  };
};

/** Convert DOM mutation records to one rrweb mutation payload. */
export const describeMutations = (
  records: MutationRecord[],
  serializer: Serializer,
  onRemoved?: (node: Node) => void
): MutationData | undefined => {
  const batch = new Batch(records);
  const removes = describeRemovals(batch, serializer, onRemoved);
  const { adds, emitted } = describeAdditions(batch, serializer);
  const { attributes, texts } = describeChanges(batch, emitted, serializer);
  if (adds.length || removes.length || attributes.length || texts.length) {
    return {
      adds,
      attributes,
      removes,
      source: IncrementalSource.Mutation,
      texts,
    };
  }
};

export const observeMutations = (
  onRecords: (records: MutationRecord[]) => void
) => {
  const observer = new MutationObserver(onRecords);
  return {
    observe: (root: Node) => observer.observe(root, watched),
    stop: () => observer.disconnect(),
    take: () => observer.takeRecords(),
  };
};
