import { protect } from "./emails.js";

const base64Url = (value: string) => {
  const bytes = new TextEncoder().encode(value);
  return btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
export { base64Url };

type QueryValue = boolean | number | string | null | undefined;

/** Query parameters in the order in which they were added. */
export class Query {
  private readonly pairs: [string, string][];

  constructor(pairs: [string, string][] = []) {
    this.pairs = pairs;
  }
  /** Add a value unless it is missing or empty. */
  add(name: string, value: QueryValue) {
    return value === "" ? this : this.keep(name, value);
  }
  /** Add a value even if it is empty. */
  keep(name: string, value: QueryValue) {
    if (name && value !== undefined && value !== null) {
      this.pairs.push([protect(name), protect(String(value))]);
    }
    return this;
  }
  encoded(name: string, value: string | undefined) {
    if (value) {
      this.pairs.push([name, base64Url(protect(value))]);
    }
    return this;
  }
  copy() {
    return new Query([...this.pairs]);
  }
  toString() {
    return this.pairs
      .map((pair) => pair.map(encodeURIComponent).join("="))
      .join("&");
  }
}
