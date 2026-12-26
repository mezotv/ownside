import { Batcher } from "./batcher.js";
import { hashText } from "./hash.js";
import { kinds } from "./kinds.js";
import type { Scope } from "./scope.js";

const interval = 500;
const longestKey = 5000;

const hidden = "https://fs-obfuscated.invalid";

const createSalt = () =>
  [...crypto.getRandomValues(new Uint32Array(2))]
    .map((part) => part.toString(16))
    .join("");

/**
 * Number the addresses that elements refer to. The service uses the numbers in place of
 * addresses that it cannot or must not load.
 */
export class UrlIds {
  readonly enabled: boolean;
  readonly #salt = createSalt();
  readonly #ids = new Map<string, number>();
  readonly #recorded = new Set<string>();
  readonly #batch: Batcher<[url: string, id: number]>;

  constructor({
    page,
    record,
    signal,
  }: Pick<Scope, "page" | "record" | "signal">) {
    this.enabled = !page.settings.flags.DisableImgUrlPrivacy;
    this.#batch = new Batcher(signal, interval, (pairs) =>
      record(kinds.urlIds, pairs)
    );
    if (this.enabled) {
      record(kinds.urlSalt, [this.#salt]);
    }
  }

  add(url: string) {
    const key = url.slice(0, longestKey);
    if (
      this.enabled &&
      /^(?:file|http)/iu.test(url) &&
      !this.#recorded.has(key)
    ) {
      this.#recorded.add(key);
      this.#batch.add([url, this.#idOf(key)]);
    }
  }

  /** Name an address by its number, so that only the replay can find it. */
  numbered(url: string) {
    return this.enabled
      ? `${hidden}?url-id=${this.#idOf(url.slice(0, longestKey))}`
      : url;
  }

  /** The service can find an address in a style sheet by this hash. */
  hashed(url: string) {
    const text = `${url.slice(0, longestKey)}${this.#salt}`;
    return this.enabled
      ? `${hidden}?hash=${hashText(text)}&algorithm=fnv32`
      : url;
  }

  flush() {
    this.#batch.flush();
  }

  #idOf(key: string) {
    const id = this.#ids.get(key) ?? this.#ids.size;
    this.#ids.set(key, id);
    return id;
  }
}
