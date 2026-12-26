export interface MirrorEntry {
  first?: MirrorEntry | undefined;
  id: number;
  /** An ancestor or the element itself is marked with `data-public`. */
  isPublic: boolean;
  isTainted: boolean;
  last?: MirrorEntry | undefined;
  next?: MirrorEntry | undefined;
  readonly node: Node;
  parent?: MirrorEntry | undefined;
  previous?: MirrorEntry | undefined;
  /** The open shadow root of this element. */
  shadow?: MirrorEntry | undefined;
  /** How the content is masked. */
  taint: string | undefined;
}

/**
 * Remember the tree that was recorded. Changes are computed against it, because the
 * page can move a node several times before the next event is sent.
 */
export const createMirror = () => {
  let entries = new WeakMap<Node, MirrorEntry>();
  let nodes = new Map<number, Node>();
  let nextID = 1;
  const detach = (entry: MirrorEntry) => {
    const { next, parent, previous } = entry;
    if (previous) {
      previous.next = next;
    } else if (parent?.first === entry) {
      parent.first = next;
    }
    if (next) {
      next.previous = previous;
    } else if (parent?.last === entry) {
      parent.last = previous;
    }
    if (parent?.shadow === entry) {
      parent.shadow = undefined;
    }
    entry.next = undefined;
    entry.parent = undefined;
    entry.previous = undefined;
  };
  const childrenOf = (entry: MirrorEntry) => {
    const children: MirrorEntry[] = [];
    let child = entry.first;
    while (child) {
      children.push(child);
      child = child.next;
    }
    return children;
  };
  return {
    childrenOf,
    clear() {
      for (const node of nodes.values()) {
        if (node instanceof HTMLIFrameElement) {
          Reflect.deleteProperty(node, "__lr");
        }
      }
      entries = new WeakMap();
      nodes = new Map();
      nextID = 1;
    },
    create(
      node: Node,
      details: Pick<MirrorEntry, "isPublic" | "isTainted" | "taint">
    ) {
      const entry: MirrorEntry = { ...details, id: nextID, node };
      nextID += 1;
      entries.set(node, entry);
      nodes.set(entry.id, node);
      if (node instanceof HTMLIFrameElement) {
        // A recorder inside the frame reads its ID from here.
        Object.defineProperty(node, "__lr", {
          configurable: true,
          enumerable: false,
          value: { id: entry.id },
          writable: true,
        });
      }
      return entry;
    },
    get: (node: Node | null | undefined) =>
      node ? entries.get(node) : undefined,
    idOf: (node: Node | null | undefined) =>
      node ? entries.get(node)?.id : undefined,
    /** Add an entry before another one, or at the end. */
    insert(parent: MirrorEntry, entry: MirrorEntry, next?: MirrorEntry) {
      if (entry.parent) {
        detach(entry);
      }
      const before = next?.parent === parent ? next : undefined;
      const previous = before ? before.previous : parent.last;
      entry.next = before;
      entry.parent = parent;
      entry.previous = previous;
      if (previous) {
        previous.next = entry;
      } else {
        parent.first = entry;
      }
      if (before) {
        before.previous = entry;
      } else {
        parent.last = entry;
      }
    },
    nodeOf: (id: number) => nodes.get(id),
    /** Detach the children of a node, which keep their IDs. */
    release(entry: MirrorEntry) {
      for (const child of childrenOf(entry)) {
        detach(child);
      }
    },
    /** Forget a node with everything below it. */
    remove(root: MirrorEntry) {
      detach(root);
      const waiting = [root];
      for (;;) {
        const entry = waiting.pop();
        if (!entry) {
          return;
        }
        waiting.push(
          ...childrenOf(entry),
          ...(entry.shadow ? [entry.shadow] : [])
        );
        entries.delete(entry.node);
        nodes.delete(entry.id);
        if (entry.node instanceof HTMLIFrameElement) {
          Reflect.deleteProperty(entry.node, "__lr");
        }
      }
    },
  };
};
export type Mirror = ReturnType<typeof createMirror>;
