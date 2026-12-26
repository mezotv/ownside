import type { Fields } from "@ownside/core/values";

import { eventElement, fingerprint } from "./describe.js";
import type { Root } from "./describe.js";

const hover = /:hover(?![\w-])/giu;
const notHover = /:not\(\s*:hover\s*\)/giu;
const pseudoElement = /::[\w-]+(?:\([^)]*\))?/giu;
const combinators = new Set([" ", ">", "+", "~"]);

/** Split a selector where `separates` says so, outside of quotes and brackets. */
const split = (text: string, separates: (character: string) => boolean) => {
  const parts: string[] = [];
  let part = "";
  let depth = 0;
  let quote = "";
  let isEscaped = false;
  for (const character of text) {
    if (isEscaped) {
      isEscaped = false;
    } else if (character === "\\") {
      isEscaped = true;
    } else if (quote) {
      quote = character === quote ? "" : quote;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if ("[(".includes(character)) {
      depth += 1;
    } else if ("])".includes(character)) {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && separates(character)) {
      parts.push(part, character);
      part = "";
      continue;
    }
    part += character;
  }
  return [...parts, part];
};
const compoundsOf = (selector: string) => {
  const parts = split(selector, (character) => /[\s+>~]/u.test(character))
    .map((part) => (/^\s+$/u.test(part) ? " " : part))
    .filter(Boolean);
  // A space next to another combinator has no meaning.
  return parts.filter((part, index) => {
    const previous = parts[index - 1];
    const next = parts[index + 1];
    return (
      part !== " " ||
      (previous !== undefined &&
        next !== undefined &&
        !combinators.has(previous) &&
        !combinators.has(next))
    );
  });
};
const withoutHover = (text: string) =>
  text.replaceAll(notHover, "").replaceAll(hover, "");

/** The selectors of elements whose hovering changes how the page looks. */
export const hoverTargets = (selectorText: string) => {
  const targets = new Set<string>();
  const selectors = split(selectorText, (character) => character === ",");
  for (const selector of selectors) {
    const compounds = compoundsOf(selector.trim());
    let found = false;
    let reacts = false;
    for (const [index, compound] of compounds.entries()) {
      const positive = compound.replaceAll(notHover, "");
      if (combinators.has(compound) || positive === withoutHover(compound)) {
        continue;
      }
      reacts = true;
      const own = withoutHover(compound).replaceAll(pseudoElement, "").trim();
      if (own) {
        found = true;
        const before = compounds
          .slice(0, index)
          .map((part) =>
            part === " " || !combinators.has(part) ? part : ` ${part} `
          );
        targets.add(withoutHover(`${before.join("")}${own}`).trim());
      }
    }
    if (reacts && !found) {
      const plain = withoutHover(selector).trim();
      if (plain) {
        targets.add(plain);
      }
    }
  }
  return [...targets];
};

const readRules = (sheet: CSSStyleSheet) => {
  try {
    return [...sheet.cssRules].flatMap((rule) =>
      "selectorText" in rule && String(rule.selectorText).includes(":hover")
        ? hoverTargets(String(rule.selectorText))
        : []
    );
  } catch {
    // Rules from another origin are not readable.
    return [];
  }
};
const readTargets = (root: Root) => [
  ...new Set(
    [...root.styleSheets, ...root.adoptedStyleSheets].flatMap(readRules)
  ),
];

/** Follow which elements with hover styles are under the pointer. */
export const createHover = (
  root: Root,
  idOf: (node: Node) => number | undefined,
  scrambled: boolean
) => {
  let targets: string[] | undefined;
  let current = new Map<Element, Fields>();
  const describe = (element: Element): Fields => {
    const id = idOf(element);
    const found = fingerprint(element, root, scrambled);
    return {
      ...(found && { f: found }),
      ...(id !== undefined && { ni: id }),
    };
  };
  const matching = (start: Element) => {
    const found = new Map<Element, Fields>();
    let element: Element | null = start;
    while (element) {
      try {
        if (element.matches((targets ?? []).join(","))) {
          found.set(element, describe(element));
        }
      } catch {
        // One selector that this browser rejects disables the group.
      }
      element = element.parentElement;
    }
    return found;
  };
  return {
    onOut({ relatedTarget }: MouseEvent): Fields | undefined {
      if (current.size === 0) {
        return;
      }
      const isInside =
        relatedTarget instanceof Node &&
        (root.contains(relatedTarget) ||
          ("host" in root && root.host.contains(relatedTarget)));
      if (isInside) {
        return;
      }
      const left = [...current.values()];
      current = new Map();
      return { hd: left };
    },
    onOver(event: MouseEvent): Fields | undefined {
      targets ??= readTargets(root);
      const start = eventElement(event);
      if (targets.length === 0 || !start) {
        return;
      }
      const next = matching(start);
      const entered = [...next].filter(([element]) => !current.has(element));
      const left = [...current].filter(([element]) => !next.has(element));
      current = next;
      if (entered.length === 0 && left.length === 0) {
        return;
      }
      return {
        ...(entered.length > 0 && { ha: entered.map(([, item]) => item) }),
        ...(left.length > 0 && { hd: left.map(([, item]) => item) }),
      };
    },
  };
};
