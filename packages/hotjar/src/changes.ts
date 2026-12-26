import { isOmitted, noteType } from "./privacy.js";
import type { Privacy } from "./privacy.js";
import type { NodeRecord, Tree } from "./tree.js";

const watched: MutationObserverInit = {
  attributeOldValue: true,
  attributes: true,
  characterData: true,
  characterDataOldValue: true,
  childList: true,
  subtree: true,
};

/** Number nodes in the order in which the recording met them. */
const createRanks = () => {
  const ranks = new WeakMap<Node, number>();
  let last = 0;
  return (node: Node) => {
    let rank = ranks.get(node);
    if (rank === undefined) {
      last += 1;
      rank = last;
      ranks.set(node, rank);
    }
    return rank;
  };
};
type RankOf = ReturnType<typeof createRanks>;

/** Find the longest run of increasing numbers and return the positions it uses. */
const increasing = (values: readonly number[]) => {
  const ends: number[] = [];
  const before: number[] = [];
  for (const [index, value] of values.entries()) {
    let { length } = ends;
    while (length > 0 && (values[ends[length - 1] ?? 0] ?? 0) > value) {
      length -= 1;
    }
    before[index] = ends[length - 1] ?? -1;
    ends[length] = index;
  }
  const kept = new Set<number>();
  for (let index = ends.at(-1) ?? -1; index >= 0; index = before[index] ?? -1) {
    kept.add(index);
  }
  return kept;
};

/** Undo the recorded changes of one parent to get its earlier child list. */
const earlierChildren = (parent: Node, records: readonly MutationRecord[]) => {
  const children: Node[] = [...parent.childNodes];
  for (const record of records.toReversed()) {
    for (const added of record.addedNodes) {
      const index = children.indexOf(added);
      if (index !== -1) {
        children.splice(index, 1);
      }
    }
    const previous = record.previousSibling;
    children.splice(
      previous ? children.indexOf(previous) + 1 : 0,
      0,
      ...record.removedNodes
    );
  }
  return children;
};

/**
 * Tell which children really changed their order. Children that the page took out
 * and put back in the same place do not count, and neither do children that only
 * shifted because another one moved.
 */
const reorderedChildren = (
  parent: Node,
  records: readonly MutationRecord[],
  touched: ReadonlySet<Node>
) => {
  const earlier = new Map(
    earlierChildren(parent, records).map((node, index) => [node, index])
  );
  const remaining = [...parent.childNodes].filter((node) => earlier.has(node));
  const moved: Node[] = [];
  let segment: Node[] = [];
  let lowest = -1;
  const close = (highest: number) => {
    const candidates: Node[] = [];
    for (const node of segment) {
      const index = earlier.get(node) ?? -1;
      (index > lowest && index < highest ? candidates : moved).push(node);
    }
    const kept = increasing(candidates.map((node) => earlier.get(node) ?? -1));
    moved.push(...candidates.filter((_, index) => !kept.has(index)));
    segment = [];
    lowest = highest;
  };
  // Untouched children keep their order, so they divide the list into segments.
  for (const node of remaining) {
    if (touched.has(node)) {
      segment.push(node);
    } else {
      close(earlier.get(node) ?? -1);
    }
  }
  close(Infinity);
  return moved;
};

/** Everything that a batch of records says about the nodes it names. */
class Batch {
  /** The parent before the batch, or null for a node that came from elsewhere. */
  readonly parents = new Map<Node, Node | null>();
  readonly lists = new Map<Node, MutationRecord[]>();
  readonly attributes = new Map<Element, Map<string, string | null>>();
  readonly texts = new Map<Node, string | null>();
  readonly #reachable = new Map<Node, boolean>();
  readonly #reached = new Map<Node, boolean>();
  readonly #root: Node;

  constructor(root: Node, records: readonly MutationRecord[], rankOf: RankOf) {
    this.#root = root;
    for (const record of records) {
      this.#read(record, rankOf);
    }
  }

  #read(record: MutationRecord, rankOf: RankOf) {
    const { attributeName, oldValue, target } = record;
    if (record.type === "characterData") {
      rankOf(target);
      if (!this.texts.has(target)) {
        this.texts.set(target, oldValue);
      }
      return;
    }
    if (record.type === "attributes") {
      if (target instanceof Element && attributeName) {
        rankOf(target);
        if (attributeName === "type") {
          noteType(target, oldValue);
        }
        const values = this.attributes.get(target) ?? new Map();
        if (!values.has(attributeName)) {
          values.set(attributeName, oldValue);
        }
        this.attributes.set(target, values);
      }
      return;
    }
    const records = this.lists.get(target) ?? [];
    records.push(record);
    this.lists.set(target, records);
    for (const node of record.removedNodes) {
      rankOf(node);
      if (!this.parents.has(node)) {
        this.parents.set(node, target);
      }
    }
    for (const node of record.addedNodes) {
      rankOf(node);
      if (!this.parents.has(node)) {
        this.parents.set(node, null);
      }
    }
  }

  isReachable(node: Node | null): boolean {
    if (!node || node === this.#root) {
      return node !== null;
    }
    const result =
      this.#reachable.get(node) ?? this.isReachable(node.parentNode);
    this.#reachable.set(node, result);
    return result;
  }

  wasReachable(node: Node | null): boolean {
    if (!node || node === this.#root) {
      return node !== null;
    }
    const parent = this.parents.get(node);
    const result =
      this.#reached.get(node) ??
      this.wasReachable(parent === undefined ? node.parentNode : parent);
    this.#reached.set(node, result);
    return result;
  }

  stayed(node: Node) {
    return this.isReachable(node) && this.wasReachable(node);
  }

  /** Children that left their parent and came back to it. */
  returned(parent: Node) {
    return new Set(
      [...parent.childNodes].filter((node) => this.parents.get(node) === parent)
    );
  }
}

const descend = (node: Node, visit: (node: Node) => boolean) => {
  if (visit(node)) {
    for (const child of node.childNodes) {
      descend(child, visit);
    }
  }
};

/** Sort the nodes of a batch into those that appeared, left or moved. */
const classify = (batch: Batch, byRank: (nodes: Iterable<Node>) => Node[]) => {
  const placed = new Set<Node>();
  const removed = new Set<Node>();
  for (const start of byRank(batch.parents.keys())) {
    if (batch.stayed(start)) {
      if (batch.parents.get(start) !== start.parentNode) {
        placed.add(start);
      }
    } else {
      descend(start, (node) => {
        const reachable = batch.isReachable(node);
        const reached = batch.wasReachable(node);
        if (reachable === reached || placed.has(node) || removed.has(node)) {
          return false;
        }
        (reachable ? placed : removed).add(node);
        return true;
      });
    }
  }
  for (const [parent, records] of batch.lists) {
    const returned = batch.stayed(parent) ? batch.returned(parent) : undefined;
    if (returned?.size) {
      for (const node of reorderedChildren(parent, records, returned)) {
        placed.add(node);
      }
    }
  }
  return { placed, removed };
};

/** Shorten long decimals, which animations produce in large numbers. */
const roundNumbers = (text: string) =>
  text
    .replaceAll(
      /(?<number>-?\d+\.\d+)%/gu,
      (_match, number) => `${Math.round(Number(number))}%`
    )
    .replaceAll(/-?\d+\.\d+/gu, (number) => Number(number).toFixed(1));

export interface TreeChange {
  attributes: NodeRecord[];
  placed: NodeRecord[];
  removed: NodeRecord[];
  texts: NodeRecord[];
}

/** Translate mutation records into the changes that Hotjar replays. */
export const createChanges = (
  tree: Tree,
  privacy: Privacy,
  onElement: (element: Element) => void
) => {
  const rankOf = createRanks();
  const byRank = <Item extends Node>(nodes: Iterable<Item>) =>
    [...nodes].toSorted((left, right) => rankOf(left) - rankOf(right));

  const place = (node: Node) => {
    const record = { ...tree.serialize(node) };
    if (node.previousSibling) {
      record.previousSibling = tree.serialize(node.previousSibling);
    }
    const parent = node.parentNode;
    if (parent instanceof ShadowRoot) {
      record.parentNode = tree.serialize(parent.host, { full: true });
      record.isInShadowRoot = true;
    } else if (parent) {
      record.parentNode = tree.serialize(parent);
    }
    return record;
  };
  /** A viewer inserts each node after its previous sibling, so keep sibling order. */
  const describePlaced = (nodes: ReadonlySet<Node>) => {
    const parents = new Set<Node>();
    for (const { parentNode } of nodes) {
      if (parentNode) {
        parents.add(parentNode);
      }
    }
    return byRank(parents).flatMap((parent) =>
      [...parent.childNodes].filter((node) => nodes.has(node)).map(place)
    );
  };

  const describeAttributes = (batch: Batch) => {
    const list: NodeRecord[] = [];
    for (const element of byRank(batch.attributes.keys())) {
      const changed = [...(batch.attributes.get(element) ?? [])].filter(
        ([name, oldValue]) =>
          !isOmitted(element, name) && element.getAttribute(name) !== oldValue
      );
      if (changed.length > 0 && batch.stayed(element)) {
        const record = tree.serialize(element);
        const attributes = record.attributes ?? {};
        onElement(element);
        for (const [name] of changed) {
          const value = element.getAttribute(name);
          if (value === null) {
            attributes[name] = null;
          } else {
            const rounded =
              name === "src" || name === "class" ? value : roundNumbers(value);
            const shown = privacy.attribute(element, name, rounded, false);
            attributes[shown.name] = shown.value;
          }
        }
        list.push({ ...record, attributes });
      }
    }
    return list;
  };
  const describeTexts = (batch: Batch) =>
    byRank(batch.texts.keys())
      .filter(
        (node) =>
          batch.stayed(node) && node.textContent !== batch.texts.get(node)
      )
      .map((node) => ({
        ...tree.serialize(node),
        textContent: privacy.text(node, false),
      }));

  return {
    describe(root: Node, records: readonly MutationRecord[]): TreeChange {
      const batch = new Batch(root, records, rankOf);
      const { placed, removed } = classify(batch, byRank);
      const gone = [...removed].filter((node) => tree.id(node) !== undefined);
      const change = {
        attributes: describeAttributes(batch),
        placed: describePlaced(placed),
        removed: gone.map((node) => tree.serialize(node)),
        texts: describeTexts(batch),
      };
      for (const node of removed) {
        tree.forget(node);
      }
      return change;
    },
    /** Rank the nodes of the first snapshot in document order. */
    rank: (root: Node) =>
      descend(root, (node) => {
        rankOf(node);
        return true;
      }),
  };
};

/** Watch a document and the shadow roots inside it. */
export const watchTree = (
  signal: AbortSignal,
  onRecords: (root: Node, records: MutationRecord[]) => void
) => {
  const roots = new Set<Node>();
  return (root: Node) => {
    if (signal.aborted || roots.has(root)) {
      return;
    }
    roots.add(root);
    const observer = new MutationObserver((records) =>
      onRecords(root, records)
    );
    observer.observe(root, watched);
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  };
};
