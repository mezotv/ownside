import { sharedFields, typeFields } from "./json-ld-fields.js";
import {
  isEmpty,
  isFlag,
  isNumber,
  isRecord,
  isText,
  parseJson,
} from "./values.js";
import type { Properties, Value } from "./values.js";

const longestSource = 100_000;
const longestResult = 20_000;
const mostItems = 2048;
const mostTypes = 20;

export interface JsonLdOptions {
  /** Whether an element with this ID is part of the recording. */
  hasElement: (id: string) => boolean;
  cleanUrl: (url: string) => string | undefined;
}

const typeName = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{1,100}$/iu;
const typesOf = (value: Value) => {
  const names = (Array.isArray(value) ? value : [value])
    .filter(isText)
    .map((name) => name.replace(/^https?:\/\/schema\.org\//u, ""))
    .filter((name) => typeName.test(name));
  return [...new Set(names)].slice(0, mostTypes);
};
const isPlain = (value: Value) =>
  value === null || isText(value) || isNumber(value) || isFlag(value);

/** Copy the known fields of schema.org items, so that a recording holds no other content. */
class Cleaner {
  readonly #options: JsonLdOptions;
  #left = mostItems;

  constructor(options: JsonLdOptions) {
    this.#options = options;
  }
  #address(value: Value): Value {
    return isText(value) && /^(?:https?:\/\/|\.{0,2}\/)/iu.test(value.trim())
      ? this.#options.cleanUrl(value.trim()) || undefined
      : value;
  }
  #plain(value: Value): Value {
    if (Array.isArray(value)) {
      return value.every(isPlain)
        ? value
            .map((item) => this.#address(item))
            .filter((item) => item !== undefined)
        : undefined;
    }
    return isPlain(value) ? this.#address(value) : undefined;
  }
  /** Keep an ID only when it points at an element of the recorded page. */
  #anchor(value: Value) {
    if (!isText(value)) {
      return;
    }
    const text = value.trim();
    const mark = text.indexOf("#");
    const isAddress = /^[a-z][a-z\d+.-]*:|[/?]/iu.test(text);
    if (mark === -1 && isAddress) {
      return;
    }
    const id = text.slice(mark + 1);
    return id && this.#options.hasElement(id) ? id : undefined;
  }
  #nested(value: Value, allowed: readonly string[]): Value {
    if (!Array.isArray(value)) {
      return this.item(value, allowed);
    }
    const items = value
      .map((item) => this.#nested(item, allowed))
      .filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  item(value: Value, allowed: readonly string[] = []): Properties | undefined {
    if (!isRecord(value)) {
      return;
    }
    if (this.#left === 0) {
      throw new RangeError("Too many items");
    }
    this.#left -= 1;
    const read = (name: string) =>
      Object.hasOwn(value, name) ? value[name] : undefined;
    const types = typesOf(read("@type"));
    const kept = new Map<string, Value>([
      ["@type", isText(read("@type")) ? types[0] : types],
      ["@id", this.#anchor(read("@id"))],
    ]);
    if (types.length === 0) {
      kept.delete("@type");
    }
    for (const name of sharedFields) {
      kept.set(name, this.#plain(read(name)));
    }
    const known = types.filter(
      (type) => allowed.length === 0 || allowed.includes(type)
    );
    for (const [name, rule] of known.flatMap(
      (type) => typeFields.get(type) ?? []
    )) {
      const field =
        rule === "plain"
          ? this.#plain(read(name))
          : this.#nested(read(name), rule);
      if (field !== undefined) {
        kept.set(name, field);
      }
    }
    kept.set("@graph", this.#nested(read("@graph"), []));
    const result = Object.fromEntries(
      [...kept].filter(([, field]) => field !== undefined)
    );
    return isEmpty(result) ? undefined : result;
  }
  root(value: Value): Properties | undefined {
    const context = isRecord(value) ? value["@context"] : undefined;
    if (!isText(context) || !/^https?:\/\/schema\.org\/?$/u.test(context)) {
      return;
    }
    const item = this.item(value);
    return item && { "@context": "https://schema.org", ...item };
  }
}

/** Read a JSON-LD script. Nothing remains of one that holds anything unexpected. */
export const readJsonLd = (text: string, options: JsonLdOptions) => {
  if (!text || text.length > longestSource) {
    return;
  }
  const source = parseJson(text);
  const cleaner = new Cleaner(options);
  try {
    const roots = (Array.isArray(source) ? source : [source]).map((root) =>
      cleaner.root(root)
    );
    if (roots.length === 0 || roots.includes(undefined)) {
      return;
    }
    const value = Array.isArray(source) ? roots : roots[0];
    const result = JSON.stringify(value);
    return result.length > longestResult ? undefined : { text: result, value };
  } catch {
    // Too many items, or a page function that failed.
  }
};
