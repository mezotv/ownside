import type { InAppEvents } from "./types.js";

type Listeners = {
  [Name in keyof InAppEvents]?: ((detail: InAppEvents[Name]) => void)[];
};

/** Events between the parts of in-app messaging. A listener cannot stop another. */
export class MessageEvents {
  #listeners: Listeners = {};

  on<Name extends keyof InAppEvents>(
    name: Name,
    listener: (detail: InAppEvents[Name]) => void
  ) {
    const listeners: ((detail: InAppEvents[Name]) => void)[] =
      this.#listeners[name] ?? [];
    this.#listeners = { ...this.#listeners, [name]: [...listeners, listener] };
    return () => {
      const kept: ((detail: InAppEvents[Name]) => void)[] =
        this.#listeners[name] ?? [];
      this.#listeners = {
        ...this.#listeners,
        [name]: kept.filter((entry) => entry !== listener),
      };
    };
  }

  dispatch<Name extends keyof InAppEvents>(
    name: Name,
    detail: InAppEvents[Name]
  ) {
    for (const listener of this.#listeners[name] ?? []) {
      try {
        listener(detail);
      } catch (error) {
        console.warn(`[Gist] Error in "${name}" event listener:`, error);
      }
    }
  }

  clear() {
    this.#listeners = {};
  }
}
