import { day } from "./message-storage.js";
import type { Session } from "./session.js";

const key = "gist.web.customAttributes";

/** Values that a message can show, such as the name of the visitor. */
export class CustomAttributes {
  readonly #session: Session;
  readonly #values: Map<string, string>;

  constructor(session: Session) {
    this.#session = session;
    const stored = session.storage.read<[string, string][]>(key);
    this.#values = new Map(Array.isArray(stored) ? stored : []);
  }

  set(name: string, value: string) {
    this.#values.set(name, value);
    this.#session.storage.write(key, [...this.#values], 30 * day);
  }

  clear() {
    this.#values.clear();
    this.#session.storage.remove(key);
  }

  toObject() {
    return Object.fromEntries(this.#values);
  }
}
