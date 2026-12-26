import { fromGooglePage } from "./google-page.js";

const known = new Set(["dclid", "gbraid", "gclid", "wbraid"]);
const shortest = 50;
const longest = 200;
/** The field of the message that marks it as a click. */
const markField = 16_382;
const fieldLimit = 10;

interface Reading {
  end: number;
  value: number;
}

/** Read a number of seven bits per byte. */
const readNumber = (bytes: Uint8Array, start: number): Reading | undefined => {
  let value = 0;
  let scale = 1;
  for (let index = start; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    value += (byte % 128) * scale;
    scale *= 128;
    if (byte < 128) {
      return { end: index + 1, value };
    }
  }
};

/** The place after a field, by its wire type. */
const skipField = (bytes: Uint8Array, start: number, type: number) => {
  switch (type) {
    case 0: {
      return readNumber(bytes, start)?.end;
    }
    case 1: {
      return start + 8;
    }
    case 2: {
      const size = readNumber(bytes, start);
      return size && size.end + size.value;
    }
    case 5: {
      return start + 4;
    }
    default: {
      break;
    }
  }
};

const isMarked = (bytes: Uint8Array) => {
  let start = 0;
  for (let count = 0; count < fieldLimit && start < bytes.length; count += 1) {
    const tag = readNumber(bytes, start);
    if (!tag) {
      return false;
    }
    const type = tag.value % 8;
    if (Math.floor(tag.value / 8) === markField) {
      return type === 0 && readNumber(bytes, tag.end)?.value === 1;
    }
    const end = skipField(bytes, tag.end, type);
    if (end === undefined || end > bytes.length || end <= start) {
      return false;
    }
    start = end;
  }
  return false;
};

const decode = (text: string) => {
  try {
    return Uint8Array.from(
      atob(text.replaceAll("-", "+").replaceAll("_", "/")),
      (character) => character.codePointAt(0) ?? 0
    );
  } catch {
    return new Uint8Array();
  }
};

/** A click ID under a parameter name of its own, after a Google advertisement. */
export const obfuscatedClick = (): string | undefined => {
  const parameters = new URLSearchParams(location.search);
  if (!fromGooglePage() && !parameters.get("gad_source")) {
    return;
  }
  return [...new Set(parameters.keys())]
    .filter((name) => !known.has(name))
    .map((name) => parameters.get(name) ?? "")
    .find(
      (value) =>
        value.length >= shortest &&
        value.length <= longest &&
        isMarked(decode(value))
    );
};
