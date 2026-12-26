import type { Account } from "./account.js";
import { compile } from "./expressions.js";

const verification = /\[verification (?:code|answer)\]/gu;
const bullet = "•";
const verificationLength = 7;

const digits = new Map(
  [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
  ].map((word, index) => [word, String(index)])
).set("oh", "0");
const word = `(?:${[...digits.keys()].join("|")}|\\d)`;
const spokenNumber = new RegExp(
  `\\b(?:(?:double|triple) )?${word}(?:[ ,-]+(?:(?:double|triple) )?${word})+\\b`,
  "giu"
);
const written = (text: string) => {
  let times = 1;
  let number = "";
  for (const [part] of text.toLowerCase().matchAll(/[a-z]+|\d/gu)) {
    if (part === "double" || part === "triple") {
      times = part === "double" ? 2 : 3;
    } else {
      number += (digits.get(part) ?? part).repeat(times);
      times = 1;
    }
  }
  return number;
};
/** Speech arrives as words, so a rule for digits has to see the digits. */
const hideNumbers = (text: string, hide: (text: string) => string) => {
  const parts: { source: string; text: string }[] = [];
  let end = 0;
  for (const match of text.matchAll(spokenNumber)) {
    const [source] = match;
    const plain = text.slice(end, match.index);
    parts.push(
      { source: plain, text: plain },
      { source, text: written(source) }
    );
    end = match.index + source.length;
  }
  if (parts.length === 0) {
    return text;
  }
  const rest = text.slice(end);
  parts.push({ source: rest, text: rest });
  const shown = hide(parts.map((part) => part.text).join(""));
  let offset = 0;
  return parts
    .map((part) => {
      const next = shown.slice(offset, offset + part.text.length);
      offset += part.text.length;
      return next === part.text ? part.source : next;
    })
    .join("");
};

/** Hide codes, and the parts of a visitor's text that the account wants hidden. */
export const createRedaction = ({ redactions }: Account) => {
  const patterns = redactions.flatMap(({ pattern }) => {
    // Ada uses these as they are. A text that stays readable would be worse than a slow one.
    const expression = compile(pattern.trim(), "gim");
    if (!expression) {
      console.warn(
        "[Ada] A pattern that hides text is invalid, so it is not used."
      );
    }
    return expression ? [expression] : [];
  });
  const hide = (text: string) => {
    let shown = text;
    for (const pattern of patterns) {
      shown = shown.replace(pattern, (match) => bullet.repeat(match.length));
    }
    return shown;
  };
  return (text: string, spoken = false) => {
    const hidden = hide(text);
    return (spoken ? hideNumbers(hidden, hide) : hidden).replaceAll(
      verification,
      bullet.repeat(verificationLength)
    );
  };
};
export type Redaction = ReturnType<typeof createRedaction>;
