import { sha256Hex } from "@ownside/core/digests";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Value } from "@ownside/core/values";
import {
  isFields,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

type Area = Parameters<typeof readStorage>[0];

const usualSize = 143_776;
const usualHashes = 10;

/** One text for equal values, whatever the order of their members is. */
const describe = (value: Value): string => {
  if (isFields(value) || Array.isArray(value)) {
    const entries: [string, Value][] = isFields(value)
      ? Object.entries(value)
      : listOf(value).map((item, index) => [String(index), item]);
    return entries
      .toSorted(([first], [second]) => first.localeCompare(second))
      .map(([name, item]) => `${name}#(${describe(item)})`)
      .join("|");
  }
  return String(JSON.stringify(value));
};

const decode = (text: string) =>
  Uint8Array.from(atob(text), (letter) => letter.codePointAt(0) ?? 0);
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));

/** Remembers what already happened in little room, without a list of it. */
export class UniqueFilter {
  private bits: Uint8Array<ArrayBuffer>;
  private hashes = usualHashes;
  private readonly key: string;
  private size = usualSize;
  private readonly store: Area | undefined;

  constructor(key: string, store?: Area) {
    this.key = key;
    this.store = store;
    this.bits = new Uint8Array(Math.ceil(usualSize / 8));
    this.restore();
  }

  /** Take over what an earlier page stored. A damaged entry starts again. */
  private restore() {
    const stored = this.store
      ? parseFields(readStorage(this.store, this.key))
      : undefined;
    const size = numberOf(stored?.size) ?? 0;
    const hashes = numberOf(stored?.numHashes) ?? 0;
    const text = textOf(stored?.base64BitArray);
    if (!text || size <= 0 || hashes <= 0 || hashes > 50) {
      return;
    }
    try {
      const bits = decode(text);
      if (bits.length === Math.ceil(size / 8)) {
        this.bits = bits;
        this.hashes = hashes;
        this.size = size;
      }
    } catch {
      // The entry is not base64.
    }
  }

  private places(value: Value) {
    const text = describe(value);
    return Array.from({ length: this.hashes }, (_empty, index) => {
      const place =
        Number(`0x${sha256Hex(`${text}${index}`).slice(0, 8)}`) % this.size;
      return { byte: Math.floor(place / 8), mask: 2 ** (place % 8) };
    });
  }

  private isSet({ byte, mask }: { byte: number; mask: number }) {
    return Math.floor((this.bits[byte] ?? 0) / mask) % 2 === 1;
  }

  /** Whether the value is new. */
  add(value: Value) {
    let isNew = false;
    for (const place of this.places(value)) {
      if (!this.isSet(place)) {
        isNew = true;
        this.bits[place.byte] = (this.bits[place.byte] ?? 0) + place.mask;
      }
    }
    if (isNew && this.store) {
      writeStorage(
        this.store,
        this.key,
        JSON.stringify({
          base64BitArray: encode(this.bits),
          numHashes: this.hashes,
          size: this.size,
        })
      );
    }
    return isNew;
  }

  mayHave(value: Value) {
    return this.places(value).every((place) => this.isSet(place));
  }
}
