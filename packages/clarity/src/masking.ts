import { replaceCssAddresses } from "@ownside/core/css-addresses";

import { Privacy } from "./codes.js";
import type { PrivacyLevel } from "./codes.js";

const visible = /\S/gu;
const letters = /[\p{L}\p{M}]/gu;
const digits = /\p{N}/gu;
const currency = /\p{Sc}/u;
const identifying = /[\p{Nd}@]/u;
const words = /[^\t\n\r ]+/gu;

const bullets = (text: string) =>
  text.replaceAll(visible, (match) => "•".repeat(match.length));

/** Hide letters and digits but keep punctuation and spacing. */
export const redact = (text: string, letter: string, digit: string) =>
  text.replaceAll(letters, letter).replaceAll(digits, digit);

/** Hide a field value and round its length up to a multiple of five. */
const fixedWidth = (text: string) => {
  const groups = Math.floor(text.length / 5) + 1;
  return [
    "•".repeat(5),
    ...Array.from({ length: groups - 1 }, () => "•".repeat(4)),
  ].join(" ");
};

/** Replace text by its length. Keep the surrounding whitespace, which affects layout. */
const lengthOnly = (text: string) => {
  const content = text.trim();
  if (!content) {
    return text;
  }
  const start = text.indexOf(content);
  const end = start + content.length;
  return text.slice(0, start) + content.length.toString(36) + text.slice(end);
};

/** Hide words that contain a digit or an at sign, except prices. */
const redactIdentifiers = (text: string) =>
  text.replaceAll(words, (word) =>
    identifying.test(word) && !currency.test(word)
      ? redact(word, "▪", "▫")
      : word
  );

const isText = (hint: string) => hint === "*T" || hint === "data-";
const isEntry = (hint: string) =>
  hint === "value" || hint === "input" || hint === "click" || hint === "change";
const media = new Set([
  "alt",
  "background",
  "poster",
  "src",
  "srcset",
  "title",
]);
const isMedia = (hint: string) => media.has(hint);
const isAddress = (hint: string) =>
  isMedia(hint) || hint === "href" || hint === "xlink:href";

/** Hide the pictures in a style, and keep the rest of it. */
const withoutPictures = (style: string) => replaceCssAddresses(style, () => "");

const maskSensitive = (value: string, hint: string) => {
  if (hint === "input" || hint === "change") {
    return fixedWidth(value);
  }
  return ["*T", "click", "placeholder", "value"].includes(hint)
    ? redactIdentifiers(value)
    : value;
};

const maskText = (
  value: string,
  hint: string,
  hideImages: boolean,
  compact: boolean
) => {
  if (isText(hint)) {
    return compact ? lengthOnly(value) : bullets(value);
  }
  if (isEntry(hint)) {
    return fixedWidth(value);
  }
  if (hint === "placeholder") {
    return bullets(value);
  }
  if (hideImages && hint === "style") {
    return withoutPictures(value);
  }
  if (hideImages && isAddress(hint)) {
    return value.startsWith("blob:") ? "blob:" : "";
  }
  return value;
};

const maskAll = (
  value: string,
  hint: string,
  level: PrivacyLevel,
  compact: boolean
) => {
  if (isEntry(hint)) {
    return "•".repeat(4);
  }
  if (hint === "checksum") {
    return "";
  }
  if (level === Privacy.Snapshot) {
    if (isText(hint)) {
      return redact(value, "▪", "▫");
    }
    if (hint === "style") {
      return withoutPictures(value);
    }
    return isMedia(hint) ? "" : value;
  }
  if (isText(hint)) {
    return compact ? lengthOnly(value) : bullets(value);
  }
  return value;
};

/**
 * Hide a value according to the privacy level of its node. The hint is an
 * attribute name, `*T` for text or the name of the interaction that read it.
 */
export const mask = (
  value: string,
  hint: string,
  level: PrivacyLevel,
  compact = false
) => {
  if (!value || level === Privacy.None) {
    return value;
  }
  if (level === Privacy.Sensitive) {
    return maskSensitive(value, hint);
  }
  return level === Privacy.Exclude || level === Privacy.Snapshot
    ? maskAll(value, hint, level, compact)
    : maskText(value, hint, level === Privacy.TextImage, compact);
};

/** Whether a node is text that the server must treat as masked. */
export const isMaskedText = (tag: string, level: PrivacyLevel) =>
  tag === "*T" && level !== Privacy.None && level !== Privacy.Sensitive;

/** Read the name of a parameter as a server does. */
const parameterName = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};

/** Remove the values of query parameters that the project asked to drop. */
export const cleanUrl = (url: string, drop: readonly string[]) => {
  const [path = "", query] = url.split("?");
  if (!drop.length || !path || query === undefined) {
    return url;
  }
  const kept = query.split("&").map((pair) => {
    const name = pair.split("=", 1)[0] ?? "";
    const isDropped = drop.includes(name) || drop.includes(parameterName(name));
    return isDropped && pair.includes("=") ? `${name}=*na*` : pair;
  });
  return `${path}?${kept.join("&")}`;
};
