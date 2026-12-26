import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { isElement } from "@ownside/replay/dom";
import { frameAddress } from "@ownside/replay/frame-address";

import { hideAttributes, hidesAttribute } from "./privacy.js";
import { isRecordedAttribute } from "./tree.js";
import type { NodeRecord, Tree } from "./tree.js";

export interface NodeChange extends Fields {
  n: NodeRecord[];
  /** `a` adds nodes and `r` removes them. */
  t: "a" | "r";
}
export interface AttributeChange extends Fields {
  a: Fields;
  i: number;
}
export interface Changes extends Fields {
  a: AttributeChange[];
  c: NodeChange[];
  /** The host element of the frame or shadow root that changed. */
  rn?: number | string | undefined;
  ss?: Fields | undefined;
  t: NodeRecord[];
}
export const noChanges = (): Changes => ({ a: [], c: [], t: [] });
export const hasChanges = ({ a, c, t }: Changes) =>
  a.length + c.length + t.length > 0;

const whole = { parent: true, recursive: true, sibling: true };

/** Turn the records of a mutation observer into the changes that a player replays. */
export const describeChanges = (
  tree: Tree,
  records: readonly MutationRecord[]
) => {
  tree.remember(records);
  const changes = noChanges();
  const attributes = new Map<number, Fields>();
  const removed = new Set<number>();
  const describeNodes = (nodes: NodeList, compact: boolean) =>
    Array.from(nodes, (node) =>
      tree.describe(node, { ...whole, compact })
    ).filter((node) => node !== null);
  const readAttribute = (element: Element, name: string): Value => {
    const written = element.getAttribute(name);
    const value = written && frameAddress(element, name, written);
    if (!value || !tree.isHidden(element)) {
      return value;
    }
    const shown = new Map([[name, value]]);
    hideAttributes(element.tagName, shown);
    return shown.get(name);
  };
  const onAttribute = (target: Node, name: string | null) => {
    if (
      !isElement(target) ||
      name === null ||
      !isRecordedAttribute(name) ||
      hidesAttribute(target, name)
    ) {
      return;
    }
    const id = tree.describe(target, { compact: true })?.i;
    if (id !== undefined) {
      const known = attributes.get(id) ?? {};
      known[name] = readAttribute(target, name);
      attributes.set(id, known);
    }
  };
  for (const {
    addedNodes,
    attributeName,
    removedNodes,
    target,
    type,
  } of records) {
    if (type === "childList") {
      const added = describeNodes(addedNodes, false);
      if (added.length > 0) {
        changes.c.push({ n: added, t: "a" });
      }
      const gone = describeNodes(removedNodes, true);
      if (gone.length > 0) {
        changes.c.push({ n: gone, t: "r" });
      }
      for (const { i: id } of gone) {
        removed.add(id);
      }
    } else if (type === "characterData") {
      const text = tree.describe(target, { parent: true, sibling: true });
      if (text) {
        changes.t.push({ ...text, textContent: text.t });
      }
    } else {
      onAttribute(target, attributeName);
    }
  }
  for (const [id, values] of [...attributes].toSorted(
    ([left], [right]) => left - right
  )) {
    if (!removed.has(id)) {
      changes.a.push({ a: values, i: id });
    }
  }
  return changes;
};

interface Merged {
  attributes?: AttributeChange;
  change?: NodeChange | undefined;
  children: number[];
  /** The node came and went, so nothing about it needs to be told. */
  isGone: boolean;
  text?: NodeRecord;
}

const createEntries = () => {
  const nodes = new Map<number, Merged>();
  return {
    nodes,
    of(id: number) {
      const known = nodes.get(id);
      if (known) {
        return known;
      }
      const created: Merged = { children: [], isGone: false };
      nodes.set(id, created);
      return created;
    },
  };
};
type Entries = ReturnType<typeof createEntries>;
const forget = (entries: Entries, entry: Merged) => {
  for (const gone of [entry, ...entry.children.map((id) => entries.of(id))]) {
    gone.change = undefined;
    gone.isGone = true;
  }
};
/** Changes of nodes that were removed and came back are returned. */
const mergeNodes = (entries: Entries, changes: readonly NodeChange[]) => {
  const returned: NodeChange[] = [];
  for (const { n: changed, t: kind } of changes) {
    for (const node of changed) {
      const entry = entries.of(node.i);
      const previous = entry.change?.t;
      if (kind === "r" && previous === "a") {
        forget(entries, entry);
      } else if (kind === "a" && previous === "r") {
        returned.push({ n: [node], t: kind });
      } else {
        const parent = fieldsOf(node.parentNode).i;
        if (kind === "a" && parent) {
          entries.nodes.get(Number(parent))?.children.push(node.i);
        }
        entry.change = { n: [node], t: kind };
      }
    }
  }
  return returned;
};

/** Combine the changes of a short time and drop the ones that cancel out. */
export const mergeChanges = (all: readonly Changes[]): Changes => {
  const [first = noChanges()] = all;
  if (all.length === 1) {
    return first;
  }
  const entries = createEntries();
  const returned = mergeNodes(
    entries,
    all.flatMap(({ c }) => c)
  );
  for (const change of all.flatMap(({ a }) => a)) {
    const entry = entries.of(change.i);
    entry.attributes = {
      a: { ...entry.attributes?.a, ...change.a },
      i: change.i,
    };
  }
  for (const node of all.flatMap(({ t }) => t)) {
    entries.of(node.i).text = node;
  }
  const merged = noChanges();
  for (const { attributes, change, isGone, text } of entries.nodes.values()) {
    if (attributes && !isGone) {
      merged.a.push(attributes);
    }
    if (change) {
      merged.c.push(change);
    }
    if (text) {
      merged.t.push(text);
    }
  }
  merged.c.push(...returned);
  return merged;
};
