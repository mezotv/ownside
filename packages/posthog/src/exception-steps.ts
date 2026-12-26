import type { ErrorTrackingOptions } from "./options.js";
import { isNumber, isRecord, omit, parseJson, stringify } from "./values.js";
import type { Properties } from "./values.js";

const reserved = ["$message", "$timestamp"];
const defaultLimit = 32_768;

interface Step {
  value: Properties;
  size: number;
}
/** Keep the latest steps before an error, within a limit on their size. */
export class ExceptionSteps {
  readonly #options: () => ErrorTrackingOptions["exception_steps"];
  #steps: Step[] = [];

  constructor(options: () => ErrorTrackingOptions["exception_steps"]) {
    this.#options = options;
  }
  get enabled() {
    return this.#options()?.enabled ?? true;
  }
  get #limit() {
    const limit = this.#options()?.max_bytes;
    return isNumber(limit) && Number.isFinite(limit) && limit >= 0
      ? Math.floor(limit)
      : defaultLimit;
  }
  get size() {
    let size = 0;
    for (const step of this.#steps) {
      size += step.size;
    }
    return size;
  }
  /** Returns false if the message is empty. */
  add(message: string, properties: Properties = {}) {
    if (!message.trim()) {
      return false;
    }
    // Copy the step, because the page may change its data later.
    const text = stringify({
      $message: message,
      $timestamp: new Date().toISOString(),
      ...omit(properties, reserved),
    });
    const value = parseJson(text);
    const size = new TextEncoder().encode(text).length;
    if (isRecord(value) && size <= this.#limit) {
      this.#steps.push({ size, value });
      this.trim();
    }
    return true;
  }
  trim() {
    while (this.size > this.#limit) {
      this.#steps.shift();
    }
  }
  get values() {
    return this.#steps.map(({ value }) => value);
  }
  /** Forget the steps up to and including one that was sent. */
  clear(last?: Properties) {
    const index = last
      ? this.#steps.findIndex(({ value }) => value === last)
      : this.#steps.length;
    this.#steps.splice(0, index + 1);
  }
}
