import type { Fields } from "@ownside/core/values";

/** The events that scripts of the merchant can send and receive. */
export class PageEvents extends EventTarget {
  dispatch(event: Fields) {
    return this.dispatchEvent(
      new CustomEvent(String(event.type), { detail: event })
    );
  }
}
