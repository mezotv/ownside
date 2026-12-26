import { fieldsOf } from "@ownside/core/values";

import { cloneData } from "./limits.js";
import type { Message } from "./messages.js";

const batch = 20;
/** Events in memory that wait until Heap knows the user, session and page view. */
export class EventQueue {
  #busy = new Set<string>();
  #waiting: Message[] = [];
  add(message: Message) {
    this.#waiting.push({
      ...message,
      info: fieldsOf(cloneData(message.info)),
    });
  }
  /** Take events that are not being processed yet. They stay until `remove`. */
  take(count = batch) {
    const taken = this.#waiting
      .filter(({ id }) => !this.#busy.has(id))
      .slice(0, count);
    for (const { id } of taken) {
      this.#busy.add(id);
    }
    return taken;
  }
  remove(messages: readonly Message[]) {
    const ids = new Set(messages.map(({ id }) => id));
    this.#waiting = this.#waiting.filter(({ id }) => !ids.has(id));
    for (const id of ids) {
      this.#busy.delete(id);
    }
  }
  /** Offer events again that were taken but not sent. */
  release() {
    this.#busy.clear();
  }
}
