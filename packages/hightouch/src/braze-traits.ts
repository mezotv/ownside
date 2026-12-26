import { isFields } from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

/** Reads traits once each. What nobody takes becomes a custom attribute. */
export class BrazeTraits {
  readonly #address: Fields;
  readonly #rest: Fields;

  constructor(traits: Fields) {
    const { address, ...rest } = traits;
    const structured = isFields(address);
    this.#address = structured ? { ...address } : {};
    this.#rest = structured ? rest : { ...traits };
  }

  /** The first name with a value wins, and the others are used up as well. */
  take(names: readonly string[]) {
    let found: Value;
    for (const name of names) {
      const nested = name.startsWith("address.");
      const holder = nested ? this.#address : this.#rest;
      const key = nested ? name.slice("address.".length) : name;
      const value = holder[key];
      Reflect.deleteProperty(holder, key);
      if (found === undefined) {
        found = value;
      }
    }
    return found;
  }

  rest() {
    return [...Object.entries(this.#address), ...Object.entries(this.#rest)];
  }
}
