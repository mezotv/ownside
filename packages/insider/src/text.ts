import { isFields, isFlag, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Insider treats these as missing. Zero counts as a value. */
export const isMissing = (value: Value) =>
  value === "" ||
  value === undefined ||
  value === null ||
  value === false ||
  value === "null" ||
  value === "unknown";

export const hasFields = (value: Value): value is Fields =>
  isFields(value) && Object.keys(value).length > 0;

/** The 32-bit text hash that Insider uses for IDs and duplicate checks. */
export const hashText = (text: string) => {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-math-trunc, unicorn/prefer-code-point -- The hash is defined on 32-bit integers and UTF-16 units.
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
};

const leading = /^\s*(?<number>[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iu;
/** Read the number at the start of a text. Anything else gives NaN. */
export const leadingNumber = (value: Value) =>
  isNumber(value)
    ? value
    : Number(leading.exec(String(value))?.groups?.number ?? Number.NaN);

export const encodeText = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
};
export const decodeText = (text: string) => {
  try {
    const bytes = Uint8Array.from(
      atob(text),
      (character) => character.codePointAt(0) ?? 0
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "";
  }
};

export const isEmail = (value: Value): value is string => {
  if (
    !isText(value) ||
    /[^\u0020-\u007E]/u.test(value) ||
    /@xn--/iu.test(value)
  ) {
    return false;
  }
  return /^[^<>()[\]\\.,;:\s@"]+(?:\.[^<>()[\]\\.,;:\s@"]+)*@(?:[a-z\d-]+\.)+[a-z]{2,}$/iu.test(
    value
  );
};

/** Shorten a text. Other values are reduced to something safe to log. */
export const capValue = (value: Value, length: number): Value => {
  if (isText(value)) {
    return value.slice(0, length);
  }
  if (
    value === null ||
    value === undefined ||
    isNumber(value) ||
    isFlag(value)
  ) {
    return value;
  }
  return "object";
};

/** A short random text in base 36. */
export const randomText = (length: number) => {
  const digits = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(digits, (digit) => (digit % 36).toString(36)).join("");
};
