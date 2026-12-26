import { fieldsOf, isText, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Flags } from "./types.js";

const isNameList = (flags: Flags | undefined): flags is readonly string[] =>
  Array.isArray(flags);

/** Read flag values from the page. Encrypted values are plain strings. */
const readMarkup = (elements: Iterable<Element>) => {
  const encrypted: string[] = [];
  const plain: Fields = {};
  for (const { textContent } of elements) {
    const value = parseValue(textContent);
    if (isText(value)) {
      encrypted.push(value);
    } else {
      Object.assign(
        plain,
        Array.isArray(value) ? { ...value } : fieldsOf(value)
      );
    }
  }
  return { encrypted, plain };
};

/** Describe the feature flags that applied to an event. */
export const collectFlags = (flags: Flags | undefined): Fields | undefined => {
  if (flags && !isNameList(flags)) {
    return { p: flags };
  }
  const elements = document.querySelectorAll("[data-flag-values]");
  if (!elements.length || flags === null || flags?.length === 0) {
    return;
  }
  const { encrypted, plain } = readMarkup(elements);
  if (!flags) {
    return { e: encrypted, p: plain };
  }
  const names = [...new Set(flags)].filter((name) => isText(name));
  if (!names.length && !Object.keys(plain).length) {
    return;
  }
  return {
    e: names.length ? [...new Set(encrypted)] : undefined,
    k: names,
    p: plain,
  };
};
