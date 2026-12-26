import { plainCipher } from "./cipher.js";
import type { Cipher } from "./cipher.js";
import { isFull } from "./engines.js";
import type { Engine } from "./engines.js";
import { errorOf } from "./logger.js";
import type { ErrorReport } from "./logger.js";
import { isPresent, isText } from "./values.js";
import type { Value } from "./values.js";

/** JSON values in one storage engine. */
export class Store {
  readonly #cipher: Cipher;
  readonly engine: Engine;
  readonly #report: ErrorReport;

  constructor(engine: Engine, report: ErrorReport, cipher = plainCipher) {
    this.engine = engine;
    this.#report = report;
    this.#cipher = cipher;
  }

  get(key: string): Value {
    let opened: Value;
    try {
      const raw = this.engine.get(key);
      opened = isText(raw) && raw.trim() ? this.#cipher.decrypt(raw) : raw;
      if (!isPresent(opened) || opened === "") {
        return null;
      }
      return JSON.parse(String(opened));
    } catch (error) {
      if (opened !== undefined) {
        // The value cannot be read later either.
        this.engine.remove(key);
      }
      this.#report(
        "Store",
        `Failed to retrieve or parse data for "${key}" from storage`,
        errorOf(error)
      );
      return null;
    }
  }

  /** Returns false when the storage is full. */
  set(key: string, value: Value) {
    try {
      this.engine.set(key, this.seal(value));
    } catch (error) {
      if (isFull(error)) {
        return false;
      }
      this.#report(
        "Store",
        `Failed to save the value for "${key}" to storage`,
        errorOf(error)
      );
    }
    return true;
  }

  seal(value: Value) {
    const text = JSON.stringify(value) ?? "";
    return text ? this.#cipher.encrypt(text) : text;
  }

  remove(key: string) {
    this.engine.remove(key);
  }
}
