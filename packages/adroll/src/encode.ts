import type { Fields, Value } from "@ownside/core/values";

/** Text of any value, as string concatenation gives it. */
export const plain = (value: Value) => `${String(value)}`;

const rotated = (letter: string) => {
  const base = letter <= "Z" ? 65 : 97;
  return String.fromCodePoint(
    (((letter.codePointAt(0) ?? base) - base + 13) % 26) + base
  );
};
/** The order is part of the encoded text. */
export type IdentityPair = [name: string, value: string | undefined];
/** AdRoll's encoding of contact details: URL-safe Base64, reversed, with rotated letters. */
export const encodeIdentity = (values: IdentityPair[]) =>
  btoa(
    new URLSearchParams(
      values.map(([name, value]) => [name, String(value)])
    ).toString()
  )
    .replaceAll("=", "")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll(/[a-z]/giu, rotated)
    .split("")
    .toReversed()
    .join("");

const limit = 300;
/** Shorten a value and replace commas, which AdRoll uses as separators. */
export const shorten = (value: string, escaped = false) => {
  const text = value.slice(0, limit).replaceAll(",", ".");
  return escaped ? escape(text) : text;
};

export const isMeaningful = (value: Value) =>
  value !== undefined &&
  value !== null &&
  value !== "undefined" &&
  value !== "null";

export const externalData = (attributes: Fields) =>
  `adroll_external_data=${escape(
    Object.entries(attributes)
      .filter(([, value]) => isMeaningful(value))
      .map(([name, value]) =>
        shorten(`${escape(name)}=${escape(plain(value))}`)
      )
      .join("&")
  )}`;

/** Copy attributes without some names. Nothing is left when the copy is empty. */
export const without = (attributes: Fields, names: string[] = []) => {
  const rest = Object.entries(attributes).filter(
    ([name]) => !names.includes(name)
  );
  return rest.length > 0 ? Object.fromEntries(rest) : null;
};
export const lowerNames = (attributes: Fields): Fields =>
  Object.fromEntries(
    Object.entries(attributes)
      .filter(([, value]) => value !== "undefined")
      .map(([name, value]) => [name.toLowerCase(), value])
  );
