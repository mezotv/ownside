/** Numbers nodes in the order in which the recorder meets them. */
export class NodeOrder {
  readonly #places = new WeakMap<Node, number>();
  #next = 1;

  meet(node: Node) {
    const known = this.#places.get(node);
    if (known !== undefined) {
      return known;
    }
    const place = this.#next;
    this.#next += 1;
    this.#places.set(node, place);
    return place;
  }

  arrange<Item extends Node>(nodes: Iterable<Item>) {
    return [...nodes].toSorted(
      (first, second) => this.meet(first) - this.meet(second)
    );
  }
}
