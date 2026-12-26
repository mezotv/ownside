import type { Logger } from "./logger.js";
import { copy, isFields, merge, sanitize, withoutEmpty } from "./values.js";
import type { Fields, Value } from "./values.js";

const reserved = new Set([
  "consentManagement",
  "library",
  "screen",
  "ua-ch",
  "userAgent",
]);
const unsafe = new Set(["__proto__", "constructor", "prototype"]);

const isUnsafe = (value: Value, seen = new Set<Value>()): boolean => {
  if ((!isFields(value) && !Array.isArray(value)) || seen.has(value)) {
    return false;
  }
  seen.add(value);
  return Object.entries(value).some(
    ([key, item]) => unsafe.has(key) || isUnsafe(item, seen)
  );
};
const warnUnsafe = (source: string, logger: Logger) =>
  logger.warn(
    `${source}:: Invalid custom context. Use a plain object without prototype pollution keys.`
  );

/** Context that a page adds. It cannot replace what identifies the browser. */
export const allowedContext = (
  value: Fields,
  source: string,
  logger: Logger
): Fields | undefined => {
  const entries = Object.entries(value).filter(([key]) => {
    if (reserved.has(key)) {
      logger.warn(
        `CustomContext:: The top-level custom context property "${key}" is reserved and was ignored.`
      );
      return false;
    }
    return true;
  });
  const isRejected = entries.some(
    ([key, item]) => unsafe.has(key) || isUnsafe(item)
  );
  if (isRejected) {
    warnUnsafe(source, logger);
    return undefined;
  }
  return Object.fromEntries(entries);
};

const isPlain = (value: Value): value is Fields =>
  isFields(value) &&
  [null, Object.prototype].includes(Object.getPrototypeOf(value));

/** Context that stays for all later events. */
export class CustomContext {
  readonly #logger: Logger;
  #value: Fields = {};

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  get(): Fields {
    return copy(this.#value);
  }
  set(value: Value) {
    const allowed = isPlain(value)
      ? allowedContext(value, "CustomContext", this.#logger)
      : warnUnsafe("CustomContext", this.#logger);
    if (allowed) {
      this.#value = withoutEmpty(merge(this.#value, sanitize(allowed)));
    }
  }
  clear() {
    this.#value = {};
  }
}
