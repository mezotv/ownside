const maximumIds = 20_000;

/** Rules that were sent before, so that a page can refer to them by number. */
export class RuleDictionary {
  readonly #limit: number;
  readonly #ids = new Map<string, number>();
  #size = 0;
  #next = 1;

  constructor(limit: number) {
    this.#limit = limit;
  }

  /** Give the numbers of all rules, or nothing if one of them has none and may not get one. */
  lookUp(rules: string[], learns: boolean) {
    const missing = rules.filter((rule) => !this.#ids.has(rule));
    const accepts = missing.every(
      (rule) => rule.length <= this.#limit && this.#next <= maximumIds
    );
    if (missing.length > 0 && !(learns && accepts)) {
      return;
    }
    const added = new Map<string, number>();
    const ids: number[] = [];
    for (const rule of rules) {
      const known = added.get(rule) ?? this.#ids.get(rule);
      if (known === undefined) {
        const id = this.#next;
        this.#next += 1;
        added.set(rule, id);
        ids.push(id);
      } else {
        ids.push(known);
        this.#use(rule, known);
      }
    }
    for (const [rule, id] of added) {
      this.#size += rule.length;
      this.#use(rule, id);
    }
    this.#forget();
    return {
      ids,
      texts: [...added].map(([rule, id]): [number, string] => [id, rule]),
    };
  }

  /** The rules that were not used for longest are at the start of the map. */
  #use(rule: string, id: number) {
    this.#ids.delete(rule);
    this.#ids.set(rule, id);
  }

  #forget() {
    for (const rule of this.#ids.keys()) {
      if (this.#size <= this.#limit) {
        return;
      }
      this.#ids.delete(rule);
      this.#size -= rule.length;
    }
  }
}
