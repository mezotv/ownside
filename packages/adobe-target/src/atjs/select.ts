import { isNode } from "./checks.js";
import type { Selection } from "./types.js";

const position = /:eq\(\s*(?<place>\d+)\s*\)/u;
/** Escape a digit that follows a dot or a hash, as in `#1st`. */
const escapeDigits = (selector: string) =>
  selector.replaceAll(
    /(?<mark>[#.]-?)(?<digit>\d)/gu,
    String.raw`$<mark>\3$<digit> `
  );
const queryAll = (contexts: ParentNode[], selector: string) => {
  const text = selector.startsWith(">") ? `:scope ${selector}` : selector;
  return [
    ...new Set(
      contexts.flatMap((context) => [...context.querySelectorAll(text)])
    ),
  ];
};

/** Find elements by a selector that can hold positions, or pass an element on. */
export const select = (selection: Selection): Element[] => {
  if (isNode(selection)) {
    return [selection];
  }
  // Splitting on the captured number gives selectors and positions in turn.
  const parts = escapeDigits(selection.trim())
    .split(position)
    .map((part) => part.trim());
  let contexts: ParentNode[] = [document];
  let found: Element[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index] ?? "";
    const place = parts[index + 1];
    if (part) {
      found = queryAll(contexts, part);
      if (place !== undefined) {
        found = found.slice(Number(place), Number(place) + 1);
      }
      contexts = found;
    }
  }
  return found;
};

/** Wait until a selection exists. The result says whether it does. */
export const whenPresent = async (
  selection: Selection,
  patience: number,
  signal: AbortSignal
) => {
  if (select(selection).length > 0) {
    return true;
  }
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const observer = new MutationObserver(() => {
    if (select(selection).length > 0) {
      resolve(true);
    }
  });
  observer.observe(document, { childList: true, subtree: true });
  const giveUp = () => resolve(false);
  const timer = setTimeout(giveUp, patience);
  signal.addEventListener("abort", giveUp, { once: true });
  try {
    return await promise;
  } finally {
    observer.disconnect();
    clearTimeout(timer);
    signal.removeEventListener("abort", giveUp);
  }
};
