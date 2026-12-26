import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import type { Settings } from "./settings.js";

const algorithm = { iv: new Uint8Array(16), name: "AES-CBC" };
const condition =
  /\[(?<name>[^\]=\s]+)\s*=\s*(?<quote>["'])(?<value>.*?)\k<quote>\]/gu;

const bytesOf = (text: string) =>
  Uint8Array.from(atob(text), (letter) => letter.codePointAt(0) ?? 0);
/** The account gives its key as a JSON Web Key, written as base64. */
const importKey = (assertion: string) => {
  const key = textOf(parseFields(atob(assertion))?.k) ?? "";
  return crypto.subtle.importKey(
    "raw",
    bytesOf(key.replaceAll("-", "+").replaceAll("_", "/")),
    algorithm.name,
    false,
    ["encrypt", "decrypt"]
  );
};
const encrypt = async (text: string, key: CryptoKey) => {
  const data = await crypto.subtle.encrypt(
    algorithm,
    key,
    new TextEncoder().encode(text)
  );
  return btoa(String.fromCodePoint(...new Uint8Array(data)));
};
const decrypt = async (text: string, key: CryptoKey) =>
  new TextDecoder().decode(
    await crypto.subtle.decrypt(algorithm, key, bytesOf(text))
  );

/**
 * Pages can encrypt the attributes of their elements. PX then encrypts the values in
 * its selectors to find these elements, and decrypts the attributes that it reports.
 */
export class AttributeCipher {
  readonly #settings: Settings;
  #key: Promise<CryptoKey> | undefined;
  #assertion = "";
  constructor(settings: Settings) {
    this.#settings = settings;
  }
  get isOn() {
    return this.#settings.text("assertion") !== undefined;
  }
  async #readKey() {
    const assertion = this.#settings.text("assertion") ?? "";
    if (!this.#key || this.#assertion !== assertion) {
      this.#assertion = assertion;
      this.#key = importKey(assertion);
    }
    return await this.#key;
  }
  async #selector(value: Value) {
    const selector = textOf(value) ?? "";
    try {
      const key = await this.#readKey();
      const found = [...selector.matchAll(condition)].filter(
        ({ groups }) => groups?.value
      );
      const values = await Promise.all(
        found.map(({ groups }) => encrypt(groups?.value ?? "", key))
      );
      let result = "";
      let end = 0;
      for (const [
        index,
        { 0: text, groups, index: start },
      ] of found.entries()) {
        const { name = "", quote = "" } = groups ?? {};
        const secret = values[index] ?? "";
        result += `${selector.slice(end, start)}[${name}=${quote}${secret}${quote}]`;
        end = start + text.length;
      }
      return result + selector.slice(end);
    } catch {
      return selector;
    }
  }
  /** Prepare the selector of an object, such as a step of a guide. */
  async #prepared(value: Value): Promise<Fields> {
    const fields = fieldsOf(value);
    return fields.cssSelector
      ? { ...fields, cssSelector: await this.#selector(fields.cssSelector) }
      : fields;
  }
  steps(steps: Value) {
    return Promise.all(listOf(steps).map((step) => this.#prepared(step)));
  }
  badges(badges: Fields[]) {
    return Promise.all(
      badges.map(async (badge) => {
        const settings = fieldsOf(badge.badgeSettings);
        const elementSelector = await this.#prepared(settings.elementSelector);
        return { ...badge, badgeSettings: { ...settings, elementSelector } };
      })
    );
  }
  rules(rules: Value) {
    return Promise.all(listOf(rules).map((rule) => this.#prepared(rule)));
  }
  async #attributes(item: Value): Promise<Value> {
    const fields = fieldsOf(item);
    if (!fields.attributes) {
      return item;
    }
    const attributes = await Promise.all(
      Object.entries(fieldsOf(fields.attributes)).map(
        async ([name, value]): Promise<[string, Value]> => {
          if (value === null || value === undefined || value === "") {
            return [name, value];
          }
          try {
            return [name, await decrypt(String(value), await this.#readKey())];
          } catch {
            return [name, value];
          }
        }
      )
    );
    return { ...fields, attributes: Object.fromEntries(attributes) };
  }
  /** Read the attributes in a description of an element and those around it. */
  tree(tree: Value[]) {
    return Promise.all(tree.map((item) => this.#attributes(item)));
  }
}
