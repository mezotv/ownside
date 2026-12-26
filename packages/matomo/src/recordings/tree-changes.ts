import { memberOf } from "@ownside/core/forms";

import type { NodeOrder } from "./node-order.js";

interface Change {
  /** The first value that each attribute had. */
  attributes: Map<string, string | null>;
  isPlaced: boolean;
  isNew: boolean;
  oldParent: Node | null;
  oldText: string | null | undefined;
}
/** What a batch of records changed in the end. */
export interface TreeSummary {
  added: Node[];
  attributes: Map<string, Element[]>;
  moved: Node[];
  removed: Node[];
  texts: Node[];
}

/** Find children that changed their place among those that stayed. */
const findReordered = (
  parent: Node,
  records: readonly MutationRecord[],
  order: NodeOrder
) => {
  const own = records.filter(
    ({ target, type }) => target === parent && type === "childList"
  );
  const before = new Map<Node, Node | null>();
  const after = new Map<Node, Node | null>();
  const next = new Map<Node | null, Node | null>();
  let previous: Node | null = null;
  for (const child of parent.childNodes) {
    after.set(child, previous);
    before.set(child, previous);
    next.set(previous, child);
    previous = child;
  }
  next.set(previous, null);
  const link = (first: Node | null, second: Node | null) => {
    next.set(first, second);
    if (second) {
      before.set(second, first);
    }
  };
  // Undo the records, the last one first, to learn the old order.
  for (const record of own.toReversed()) {
    for (const node of record.addedNodes) {
      link(before.get(node) ?? null, next.get(node) ?? null);
      before.delete(node);
    }
    let last = record.previousSibling;
    const following = record.nextSibling;
    for (const node of record.removedNodes) {
      link(last, node);
      last = node;
    }
    link(last, following);
  }
  const candidates = new Set(
    own
      .flatMap(({ removedNodes }) => [...removedNodes])
      .filter((node) => before.has(node) && after.has(node))
  );
  const answers = new Map<Node, boolean>();
  const asked = new Set<Node>();
  const isReordered = (node: Node): boolean => {
    if (!candidates.has(node)) {
      return false;
    }
    const known = answers.get(node);
    if (known !== undefined) {
      return known;
    }
    if (asked.has(node)) {
      // Two nodes that wait for each other have both moved.
      answers.set(node, true);
      return true;
    }
    asked.add(node);
    const stayedBefore = (
      places: Map<Node, Node | null>,
      others: Map<Node, Node | null>
    ) => {
      let place = places.get(node) ?? null;
      while (place && (!others.has(place) || isReordered(place))) {
        place = places.get(place) ?? null;
      }
      return place;
    };
    const isMoved = stayedBefore(after, before) !== stayedBefore(before, after);
    const answer = answers.get(node) ?? isMoved;
    answers.set(node, answer);
    return answer;
  };
  return new Set(order.arrange(candidates).filter(isReordered));
};

/** Reduce mutation records to the difference between two states of a tree. */
export class TreeChanges {
  readonly #changes = new Map<Node, Change>();
  readonly #order: NodeOrder;
  readonly #records: readonly MutationRecord[];
  readonly #reordered = new Map<Node, Set<Node>>();
  readonly #root: Node;
  readonly #isIn = new Map<Node, boolean>();
  readonly #wasIn = new Map<Node, boolean>();

  constructor(
    root: Node,
    records: readonly MutationRecord[],
    order: NodeOrder
  ) {
    this.#root = root;
    this.#records = records;
    this.#order = order;
    for (const record of records) {
      this.#read(record);
    }
  }

  #changeOf(node: Node) {
    this.#order.meet(node);
    const known = this.#changes.get(node);
    if (known) {
      return known;
    }
    const change: Change = {
      attributes: new Map(),
      isNew: false,
      isPlaced: false,
      oldParent: null,
      oldText: undefined,
    };
    this.#changes.set(node, change);
    return change;
  }

  #read(record: MutationRecord) {
    if (record.type === "childList") {
      for (const node of record.removedNodes) {
        const change = this.#changeOf(node);
        change.isPlaced = true;
        if (change.isNew || change.oldParent) {
          change.isNew = false;
        } else {
          change.oldParent = record.target;
        }
      }
      for (const node of record.addedNodes) {
        const change = this.#changeOf(node);
        change.isPlaced = true;
        change.isNew = true;
      }
      return;
    }
    const change = this.#changeOf(record.target);
    if (record.type === "characterData") {
      change.oldText ??= record.oldValue;
    } else {
      const name = record.attributeName ?? "";
      if (!change.attributes.has(name)) {
        change.attributes.set(name, record.oldValue);
      }
    }
  }

  #oldParentOf(node: Node) {
    const change = this.#changes.get(node);
    if (!change?.isPlaced) {
      return memberOf(node, "parentNode");
    }
    return (
      change.oldParent ?? (change.isNew ? null : memberOf(node, "parentNode"))
    );
  }

  #reaches(
    node: Node | null,
    known: Map<Node, boolean>,
    parentOf: (child: Node) => Node | null
  ): boolean {
    if (!node || node === this.#root) {
      return node !== null;
    }
    this.#order.meet(node);
    const answer =
      known.get(node) ?? this.#reaches(parentOf(node), known, parentOf);
    known.set(node, answer);
    return answer;
  }

  #stateOf(node: Node) {
    const isIn = this.#reaches(node, this.#isIn, (child) =>
      memberOf(child, "parentNode")
    );
    const wasIn = this.#reaches(node, this.#wasIn, (child) =>
      this.#oldParentOf(child)
    );
    if (isIn) {
      return wasIn ? "kept" : "added";
    }
    return wasIn ? "removed" : "outside";
  }

  #isReordered(node: Node, parent: Node) {
    let reordered = this.#reordered.get(parent);
    if (!reordered) {
      reordered = findReordered(parent, this.#records, this.#order);
      this.#reordered.set(parent, reordered);
    }
    return reordered.has(node);
  }

  #findPlaces() {
    const added: Node[] = [];
    const removed: Node[] = [];
    const kept: Node[] = [];
    const seen = new Set<Node>();
    const visit = (node: Node, inherited?: "added" | "removed") => {
      this.#order.meet(node);
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      const state =
        inherited && !this.#changes.get(node)?.isPlaced
          ? inherited
          : this.#stateOf(node);
      if (state === "outside") {
        return;
      }
      if (state === "kept") {
        kept.push(node);
        return;
      }
      (state === "added" ? added : removed).push(node);
      for (const child of node.childNodes) {
        visit(child, state);
      }
    };
    for (const node of this.#order.arrange(this.#changes.keys())) {
      visit(node);
    }
    const reparented: Node[] = [];
    const reordered: Node[] = [];
    for (const node of this.#order.arrange(kept)) {
      const change = this.#changes.get(node);
      const parent = memberOf(node, "parentNode");
      if (change?.isPlaced && change.oldParent !== parent) {
        reparented.push(node);
      } else if (
        change?.isPlaced &&
        parent &&
        this.#isReordered(node, parent)
      ) {
        reordered.push(node);
      }
    }
    return { added, moved: [...reparented, ...reordered], removed };
  }

  summarize(): TreeSummary {
    const attributes = new Map<string, Element[]>();
    const texts: Node[] = [];
    const places = this.#records.some(({ type }) => type !== "characterData")
      ? this.#findPlaces()
      : { added: [], moved: [], removed: [] };
    for (const node of this.#order.arrange(this.#changes.keys())) {
      const change = this.#changes.get(node);
      if (!change || this.#stateOf(node) !== "kept") {
        continue;
      }
      if (change.oldText !== undefined && node.textContent !== change.oldText) {
        texts.push(node);
      }
      if (node instanceof Element) {
        for (const [name, value] of change.attributes) {
          if (value !== node.getAttribute(name)) {
            const changed = attributes.get(name) ?? [];
            attributes.set(name, [...changed, node]);
          }
        }
      }
    }
    return { ...places, attributes, texts };
  }
}
