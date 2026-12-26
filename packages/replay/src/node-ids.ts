/** Hand out ids that no other recording in this page has used. */
export class NodeIds {
  #next = 1;

  take() {
    const id = this.#next;
    this.#next += 1;
    return id;
  }
}
