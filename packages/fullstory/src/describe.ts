import { isDate, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const circular = JSON.stringify("[Circular]");
const cut = '..."';

const tagName = (value: Value) =>
  Object.prototype.toString.call(value).slice(8, -1);
/** Pages log more than JSON can carry, such as errors and elements. */
const isObject = (value: Value): value is Fields | Value[] =>
  value === Object(value) && !tagName(value).endsWith("Function");

const isNode = (value: Fields | Value[]) => {
  // SAFETY: Reading a field that is missing gives undefined, which the check refuses.
  const { nodeName, nodeType } = value as {
    nodeName?: Value;
    nodeType?: Value;
  };
  return Number(nodeType) > 0 && isPresent(nodeName) && isText(nodeName);
};

/** Text for values that JSON would turn into empty records. */
const asLeaf = (value: Value): Value => {
  if (value === undefined) {
    return "undefined";
  }
  if (isDate(value)) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toUTCString();
  }
  if (tagName(value) === "Error") {
    // SAFETY: The name belongs to errors, whose stack is not part of any standard.
    const { stack } = value as { stack?: string };
    return [String(value), stack].filter(Boolean).join(",");
  }
  return value;
};

/** Write a value as JSON that ends early when it gets too long. */
class ShortJson {
  readonly #open: Value[] = [];
  readonly #parts: string[] = [];
  #left: number;

  constructor(maximum: number) {
    this.#left = maximum;
  }

  get text() {
    return this.#parts.join("");
  }

  write(value: Value): boolean {
    const leaf = asLeaf(value);
    if (!isObject(leaf) || isNode(leaf)) {
      return this.#writeLeaf(isObject(leaf) ? String(leaf) : leaf);
    }
    if (this.#open.includes(leaf)) {
      return this.#add(circular);
    }
    if (this.#left < 2) {
      return false;
    }
    // The last bracket always fits, so that the text can be read.
    this.#left -= 2;
    this.#open.push(leaf);
    if (Array.isArray(leaf)) {
      this.#writeList(leaf);
    } else {
      this.#writeRecord(leaf);
    }
    this.#open.pop();
    return true;
  }

  #add(text: string) {
    if (text.length > this.#left) {
      return false;
    }
    this.#left -= text.length;
    this.#parts.push(text);
    return true;
  }

  #writeLeaf(value: Value) {
    const text: string | undefined = JSON.stringify(value);
    if (!text) {
      return false;
    }
    const isLong = text.length > this.#left && isText(value);
    return this.#add(
      isLong && this.#left > cut.length
        ? text.slice(0, this.#left - cut.length) + cut
        : text
    );
  }

  #writeList(list: Value[]) {
    this.#parts.push("[");
    for (const [index, item] of list.entries()) {
      const fits = index === 0 || this.#add(",");
      if (!fits || (!this.write(item) && !this.#add("null"))) {
        break;
      }
    }
    this.#parts.push("]");
  }

  #writeRecord(record: Fields) {
    this.#parts.push("{");
    let isFirst = true;
    for (const [name, item] of Object.entries(record)) {
      const place = this.#parts.length;
      const room = this.#left;
      const key = `${isFirst ? "" : ","}"${name}":`;
      if (!this.#add(key)) {
        break;
      }
      if (!this.write(item)) {
        // Leave out what has no text, such as a function.
        this.#parts.length = place;
        this.#left = room;
        continue;
      }
      isFirst = false;
    }
    this.#parts.push("}");
  }
}

/** Describe what a page logs, in at most so many characters. */
export const describeValue = (value: Value, maximum: number) => {
  if (isText(value)) {
    return value.slice(0, maximum);
  }
  try {
    const json = new ShortJson(maximum);
    json.write(value);
    return json.text;
  } catch (error) {
    return String(error);
  }
};
