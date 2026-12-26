import { frameDocument, isElement, isTag } from "./dom.js";
import { NodeIds } from "./node-ids.js";

/** Assigns stable numeric ids to live nodes. */
export class Mirror {
  readonly #ids = new WeakMap<Node, number>();
  readonly #nodes = new Map<number, Node>();
  readonly #source: NodeIds;

  constructor(source = new NodeIds()) {
    this.#source = source;
  }

  /** Return the node's id, allocating one on first use. */
  assign(node: Node) {
    let id = this.#ids.get(node);
    if (id === undefined) {
      id = this.#source.take();
      this.#ids.set(node, id);
    }
    this.#nodes.set(id, node);
    return id;
  }

  /** Return the id of a recorded node, or -1. */
  id(node: Node | null | undefined) {
    const id = node ? this.#ids.get(node) : undefined;
    return id !== undefined && this.#nodes.has(id) ? id : -1;
  }

  has(node: Node | null | undefined) {
    return this.id(node) !== -1;
  }

  node(id: number) {
    return this.#nodes.get(id);
  }

  /** Drop a removed subtree. A node keeps its id if it returns to the page. */
  forget(node: Node) {
    const id = this.#ids.get(node);
    if (id !== undefined) {
      this.#nodes.delete(id);
    }
    for (const child of node.childNodes) {
      this.forget(child);
    }
    if (isElement(node) && node.shadowRoot) {
      this.forget(node.shadowRoot);
    }
    const inner = isTag(node, "iframe") ? frameDocument(node) : null;
    if (inner) {
      this.forget(inner);
    }
  }

  clear() {
    this.#nodes.clear();
  }
}
