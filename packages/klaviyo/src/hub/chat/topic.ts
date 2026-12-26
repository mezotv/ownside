/** Something that parts of the page want to hear about. */
export class Topic {
  private readonly listeners = new Set<() => void>();

  listen(signal: AbortSignal, listener: () => void) {
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), {
      once: true,
    });
  }

  tell() {
    // oxlint-disable-next-line unicorn/no-useless-spread -- The list can change in the loop.
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
