import type { Fields, Value } from "@ownside/core/values";
import { isFields, isText, listOf } from "@ownside/core/values";

const limit = 100;
/** Facts of the page that go along with every event. */
export class GlobalContext {
  #values: Fields | undefined;
  readonly #onChange: () => void;
  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }
  get value(): Fields {
    return Object.fromEntries(
      Object.entries(this.#values ?? {}).slice(0, limit)
    );
  }
  set(values: Value, isOnce = false) {
    if (isFields(values)) {
      const current = this.#values ?? {};
      this.#values = isOnce
        ? { ...current, ...values, ...current }
        : { ...current, ...values };
    }
    this.#onChange();
  }
  remove(names: Value) {
    const removed = new Set(listOf(names).filter((name) => isText(name)));
    if (removed.size > 0) {
      this.#values = Object.fromEntries(
        Object.entries(this.#values ?? {}).filter(
          ([name]) => !removed.has(name)
        )
      );
      this.#onChange();
    }
  }
}
