import { replaceCssAddresses } from "@ownside/core/css-addresses";

import { closingAt } from "./declarations.js";
import type { AddedRule } from "./protocol.js";

const cssUrl = /url\(\s*(?<quote>["']?)/gu;
const urlEnd = /\s*\)/uy;
/** An escape, or a character that an address without quotes cannot contain. */
const bareMark = /\\(?:[\da-f]{1,6}\s?|[^])|[\s"')]/giu;

export const absoluteUrl = (value: string, base: string) => {
  const address = value.trim();
  if (!address || address.startsWith("#") || address.startsWith("data:")) {
    return value;
  }
  return URL.canParse(address, base) ? new URL(address, base).href : value;
};

const bareEnd = (text: string, from: number) => {
  bareMark.lastIndex = from;
  for (let found = bareMark.exec(text); found; found = bareMark.exec(text)) {
    if (!found[0].startsWith("\\")) {
      return found.index;
    }
  }
  return text.length;
};
/** Read the address of one url() that contains escapes. */
const readEscaped = (reference: string) => {
  let address: string | undefined;
  replaceCssAddresses(reference, (found) => {
    address ??= found;
    return address;
  });
  return address ?? "";
};
/** One more character than the kind of address, because the last one can be half an escape. */
const isKept = (address: string) => /^(?:#|data:)[^]/iu.test(address);
const resolveReference = (reference: string, address: string, base: string) => {
  const isEscaped = address.includes("\\");
  // Embedded files and fragments need no other address, so their escapes stay as written.
  // The start shows that, and a file can have many megabytes.
  if (isEscaped && isKept(readEscaped(reference.slice(0, 200)))) {
    return reference;
  }
  const read = isEscaped ? readEscaped(reference) : address;
  if (isEscaped && /^(?:#|data:)/iu.test(read)) {
    return reference;
  }
  const resolved = absoluteUrl(read, base).replaceAll('"', "%22");
  return isEscaped
    ? `url("${resolved.replaceAll("\\", String.raw`\\`).replaceAll(/[\n\f\r]/gu, "")}")`
    : `url("${resolved}")`;
};

/**
 * Resolve url() references so the text works outside its original file. Everything else stays
 * as written. A scanner reads them, because one expression fails on large embedded files.
 */
export const absoluteCss = (text: string, base: string) => {
  let result = "";
  let at = 0;
  cssUrl.lastIndex = 0;
  for (let found = cssUrl.exec(text); found; found = cssUrl.exec(text)) {
    const from = cssUrl.lastIndex;
    const quote = found.groups?.quote;
    const end = quote ? closingAt(text, from, quote) : bareEnd(text, from);
    urlEnd.lastIndex = quote ? end + 1 : end;
    if ((quote || end > from) && urlEnd.test(text)) {
      const next = urlEnd.lastIndex;
      const reference = text.slice(found.index, next);
      result += text.slice(at, found.index);
      result += resolveReference(reference, text.slice(from, end), base);
      at = next;
      cssUrl.lastIndex = next;
    } else if (!quote) {
      // Every url( before the last one ends at the same character.
      cssUrl.lastIndex = Math.max(from, text.lastIndexOf("url(", end));
    }
  }
  return result + text.slice(at);
};

const isImport = (rule: CSSRule): rule is CSSImportRule => "styleSheet" in rule;

/** Serialize a readable stylesheet. Cross-origin sheets return undefined. */
export const sheetText = (
  sheet: CSSStyleSheet | null | undefined,
  base: string
): string | undefined => {
  let rules: CSSRuleList | undefined;
  try {
    rules = sheet?.cssRules;
  } catch {
    // The browser hides rules from other origins.
  }
  if (!sheet || !rules) {
    return;
  }
  const from = sheet.href ?? base;
  return Array.from(rules, (rule) => {
    const nested = isImport(rule)
      ? sheetText(rule.styleSheet, from)
      : undefined;
    return nested ?? absoluteCss(rule.cssText, from);
  }).join("");
};

export const sheetRules = (sheet: CSSStyleSheet, base: string): AddedRule[] => {
  try {
    return Array.from(sheet.cssRules, (rule, index) => ({
      index,
      rule: absoluteCss(rule.cssText, sheet.href ?? base),
    }));
  } catch {
    return [];
  }
};

/** Locate a rule by its index in each enclosing group. */
export const rulePath = (rule: CSSRule): number[] | undefined => {
  const path: number[] = [];
  let current: CSSRule | null = rule;
  while (current) {
    const owner: CSSRule | CSSStyleSheet | null =
      current.parentRule ?? current.parentStyleSheet;
    if (!owner || !("cssRules" in owner)) {
      return;
    }
    // SAFETY: Any rule or stylesheet with cssRules exposes a CSSRuleList.
    const siblings = owner.cssRules as CSSRuleList;
    path.unshift([...siblings].indexOf(current));
    current = current.parentRule;
  }
  return path.includes(-1) ? undefined : path;
};

/** Number constructed stylesheets, which have no owner element. */
export class SheetIds {
  #ids = new WeakMap<CSSStyleSheet, number>();
  #next = 1;

  /** Start again, so that the next use of each sheet describes its rules. */
  reset() {
    this.#ids = new WeakMap();
    this.#next = 1;
  }

  has(sheet: CSSStyleSheet) {
    return this.#ids.has(sheet);
  }

  get(sheet: CSSStyleSheet) {
    return this.#ids.get(sheet);
  }

  assign(sheet: CSSStyleSheet) {
    const known = this.#ids.get(sheet);
    if (known !== undefined) {
      return known;
    }
    const id = this.#next;
    this.#next += 1;
    this.#ids.set(sheet, id);
    return id;
  }

  /** Describe the sheet again when it is next used. */
  forget(sheet: CSSStyleSheet) {
    this.#ids.delete(sheet);
  }
}
