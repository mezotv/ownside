import { isTag } from "@ownside/replay/dom";

import type { Root } from "./describe.js";
import { hidesAttribute, isSensitive, isWritten } from "./privacy.js";

const priority = ["id", "aria-describedby", "class", "href", "src"];
const stateClasses = new Set([
  "Focus",
  "Hover",
  "hover",
  "is-active",
  "active",
  "Active",
  "over",
  "mktoInvalid",
  "mktoValid",
]);
const longestSource = 300;
const special = /['"`\\:?&!#$%^()[\]{|}*+;,.<=>@~]/gu;
const escape = (value: string) =>
  value.replaceAll(special, String.raw`\$&`).replaceAll("\n", "");

/** Names that a page gives its elements. Other attributes can hold private text. */
const plainAttributes = new Set(["class", "id", "name", "role", "type"]);

const isIgnored = (name: string, value: string, root: Root) => {
  if (!value) {
    return true;
  }
  switch (name) {
    case "id": {
      return root.querySelectorAll(`#${CSS.escape(value)}`).length > 1;
    }
    case "class": {
      return value.split(" ").some((word) => stateClasses.has(word));
    }
    case "src": {
      return value.length > longestSource;
    }
    default:
  }
  return (
    name.startsWith("data") ||
    ["action", "d", "points", "srcdoc", "style", "value"].includes(name)
  );
};
const rank = (first: Attr, second: Attr) => {
  const left = priority.indexOf(first.name);
  const right = priority.indexOf(second.name);
  if (right === -1) {
    return left === -1 ? 0 : -1;
  }
  return left - right;
};

/** Find elements by their attributes, except by what a recording of them would hide. */
const createPatterns =
  (root: Root, scrambled: boolean) => (element: Element) => {
    const isHidden =
      isSensitive(element, scrambled) || isWritten(element.parentNode);
    for (const { name, value } of [...element.attributes].toSorted(rank)) {
      const text = escape(value);
      if (
        isIgnored(name, text, root) ||
        hidesAttribute(element, name) ||
        (isHidden && !plainAttributes.has(name))
      ) {
        continue;
      }
      if (!/\b\d/u.test(text)) {
        if (name === "id") {
          return `#${text}`;
        }
        if (name === "class") {
          return `.${text.trim().replaceAll(/\s+/gu, ".")}`;
        }
      }
      return `[${name.replaceAll(":", String.raw`\:`)}="${text}"]`;
    }
  };
const tagPattern = (element: Element) => {
  const tag = element.tagName.toLowerCase();
  return tag.includes("html") ? undefined : tag;
};
const isUnique = (pattern: string | undefined, scope: ParentNode) =>
  pattern !== undefined && scope.querySelectorAll(pattern).length === 1;

/** One step for the element, or a step that a parent can contain only once. */
const stepOf = (
  element: Element,
  parent: ParentNode,
  attribute: string | undefined
) => {
  if (isUnique(attribute, parent)) {
    return attribute;
  }
  const tag = tagPattern(element);
  if (isUnique(tag, parent)) {
    return tag;
  }
  const pattern = attribute ?? tag;
  const position = [...parent.children].indexOf(element) + 1;
  return pattern === undefined || position === 0
    ? undefined
    : `> ${pattern}:nth-child(${position})`;
};

const pathOf = (start: Element, root: Root, scrambled: boolean) => {
  const patternOf = createPatterns(root, scrambled);
  const steps: string[] = [];
  let element: Element | null = start;
  while (element) {
    const attribute = patternOf(element);
    const whole = [attribute, tagPattern(element)].find((pattern) =>
      isUnique(pattern, root)
    );
    if (whole !== undefined) {
      steps.unshift(whole);
      break;
    }
    const parent: ParentNode | null = element.parentNode;
    const step = parent && stepOf(element, parent, attribute);
    if (step) {
      steps.unshift(step);
    }
    element = parent instanceof Element ? parent : null;
  }
  return steps.join(" ");
};

/**
 * The original takes a form or a list for the controls in it, which stops most
 * shortening. Selectors identify elements in the dashboard, so they must agree.
 */
const targetsOf = (element: Element): readonly Element[] => {
  if (isTag(element, "form") && element.length > 0) {
    return [...element.elements];
  }
  return isTag(element, "select") && element.length > 0
    ? [...element.options]
    : [element];
};

/** Shorten one step while the whole selector still finds only the element. */
const createShortener = (targets: readonly Element[], root: Root) => {
  const finds = (selector: string) => {
    const found = new Set(root.querySelectorAll(selector));
    return (
      found.size === targets.length &&
      targets.every((target) => found.has(target))
    );
  };
  const viaTag = (step: string, head: string, tail: string) => {
    const holder = [...root.querySelectorAll(head + step)].find((candidate) =>
      targets.some((target) => candidate.contains(target))
    );
    const tag = holder?.tagName.toLowerCase();
    return tag !== undefined && finds(head + tag + tail) ? tag : undefined;
  };
  const dropClasses = (start: string, head: string, tail: string) => {
    let step = start;
    const classes = step
      .trim()
      .split(".")
      .slice(1)
      .map((name) => `.${name}`)
      .toSorted((left, right) => left.length - right.length);
    for (const name of classes) {
      const shorter = step.replace(name, "").trim();
      const selector = (head + shorter + tail).trim();
      if (!selector || selector.startsWith(">") || selector.endsWith(">")) {
        break;
      }
      if (finds(selector)) {
        step = shorter;
      }
    }
    return (step.match(/\./gu)?.length ?? 0) > 2
      ? (viaTag(step, head, tail) ?? step)
      : step;
  };
  return (before: string, start: string, after: string) => {
    const head = before && `${before} `;
    const tail = after && ` ${after}`;
    let step = start;
    if (step.includes("]")) {
      const bare = step.replace(/[=].*$/u, "]");
      step = finds(head + bare + tail)
        ? bare
        : (viaTag(bare, head, tail) ?? step);
    }
    if (step.includes(">")) {
      const loose = step.replace(">", "");
      step = finds(head + loose + tail) ? loose : step;
    }
    if (step.includes(":nth-child")) {
      const typed = step.replaceAll("nth-child", "nth-of-type");
      step = finds(head + typed + tail) ? typed : step;
    }
    return /\.\S+\.\S+/u.test(step) ? dropClasses(step, head, tail) : step;
  };
};

const outsideQuotes = /\s+(?=(?:(?:[^"]*"){2})*[^"]*$)/u;
const optimize = (selector: string, element: Element, root: Root) => {
  const targets = targetsOf(element);
  const shorten = createShortener(targets, root);
  const steps = selector.replaceAll("> ", ">").split(outsideQuotes);
  if (steps.length < 2) {
    return shorten("", selector, "");
  }
  const kept = [steps.pop() ?? ""];
  while (steps.length > 1) {
    const step = steps.pop() ?? "";
    const before = steps.join(" ");
    const after = kept.join(" ");
    // A step that the selector does not need goes away completely.
    if (root.querySelectorAll(`${before} ${after}`).length !== targets.length) {
      kept.unshift(shorten(before, step, after));
    }
  }
  kept.unshift(shorten("", steps[0] ?? "", kept.join(" ")));
  const last = kept.pop() ?? "";
  kept.push(shorten(kept.join(" "), last, ""));
  return kept.join(" ").replaceAll(">", "> ").trim();
};

export const selectorOf = (
  element: Element,
  root: Root,
  /** Whether the site hides all text that no class shows. */
  scrambled: boolean
) => {
  try {
    return optimize(pathOf(element, root, scrambled), element, root);
  } catch {
    // Some attribute values cannot appear in a selector.
  }
};
