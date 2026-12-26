import { memberOf } from "@ownside/core/forms";
import { isShadowRoot } from "@ownside/replay/dom";

import { attributeOf, classesOf, isElement, nameOf, parentOf } from "./dom.js";
import { isString } from "./items.js";
import type { Item } from "./items.js";

const longestPath = 1000;

/** One element of the path from a node to the body. */
export interface PathStep {
  classList?: string[];
  id?: string;
  nodeName: string;
  nthChild?: number;
}
/** One element that a selector asks for. */
export interface SelectorStep {
  classList: string[];
  id?: string;
  /** The element must be a child of the one before it. */
  isChild: boolean;
  nodeName?: string;
  /** A position, `odd` or `even`. */
  nthChild?: string;
}

export const nodeNameOf = (node: Node) =>
  isShadowRoot(node) && node.mode === "open"
    ? "$shadow-root"
    : nameOf(node).toLowerCase();

/** Describe an element without its position. */
export const pathStep = (element: Element): PathStep => {
  const id = attributeOf(element, "id");
  return {
    nodeName: nameOf(element).toLowerCase(),
    ...(id && { id }),
    ...(classesOf(element).length > 0 && {
      classList: [...classesOf(element)],
    }),
  };
};
const positionOf = (node: Node) => {
  const parent = parentOf(node);
  if (!parent || !("children" in parent)) {
    return;
  }
  let position = 1;
  let sibling = isElement(node)
    ? memberOf(node, "previousElementSibling")
    : null;
  while (sibling) {
    position += 1;
    sibling = memberOf(sibling, "previousElementSibling");
  }
  return position;
};

/** Describe a node and its ancestors below the body, within a size limit. */
export const nodePath = (node: Node) => {
  const steps: PathStep[] = [];
  let size = 0;
  let current: Node | null = node;
  while (current) {
    const parent: Node | null =
      parentOf(current) ?? (isShadowRoot(current) ? current.host : null);
    const nodeName = nodeNameOf(current);
    if (!parent || nodeName === "body") {
      break;
    }
    const step: PathStep = isElement(current)
      ? pathStep(current)
      : { nodeName };
    size +=
      nodeName.length +
      (step.id?.length ?? 0) +
      (step.classList ?? []).reduce((sum, { length }) => sum + length, 0);
    if (size > longestPath) {
      break;
    }
    const nthChild = positionOf(current);
    steps.push({ ...step, ...(nthChild !== undefined && { nthChild }) });
    current = parent;
  }
  return steps;
};

const stepPattern =
  /^(?<nodeName>[\w-]+)?(?::nth-child\((?<nthChild>[1-9]\d*|odd|even)\))?(?<rest>.*)$/iu;
const partPattern = /(?<kind>[#.])(?<name>(?:\\.|[^#.\\])+)/gu;
const unescapeName = (name: string) => name.replaceAll(/\\./gu, ".");

const parseStep = (text: string, isChild: boolean): SelectorStep => {
  const {
    nodeName,
    nthChild,
    rest = "",
  } = stepPattern.exec(text)?.groups ?? {};
  const parts = [...rest.matchAll(partPattern)].map(({ groups }) => ({
    kind: groups?.kind,
    name: unescapeName(groups?.name ?? ""),
  }));
  const id = parts.findLast(({ kind }) => kind === "#")?.name;
  return {
    classList: parts
      .filter(({ kind }) => kind === ".")
      .map(({ name }) => name.toLowerCase()),
    isChild,
    ...(id !== undefined && { id }),
    ...(nodeName && { nodeName }),
    ...(nthChild && { nthChild: nthChild.toLowerCase() }),
  };
};
/** Read a selector. Attribute selectors are not supported and give undefined. */
export const parseSelector = (selector: string) => {
  const steps: SelectorStep[] = [];
  for (const token of selector
    .trim()
    .replaceAll(/\s*>\s*/gu, " >")
    .split(/\s+/u)) {
    const isChild = token.startsWith(">");
    const text = isChild ? token.slice(1) : token;
    if (/^[\w-]*[[\]]/u.test(text)) {
      return;
    }
    steps.push(parseStep(text, isChild));
  }
  return steps;
};

const isAt = (wanted: string, position: number | undefined) => {
  if (wanted === "odd" || wanted === "even") {
    return (
      position !== undefined && position % 2 === (wanted === "odd" ? 1 : 0)
    );
  }
  return Number(wanted) === position;
};
const fits = (wanted: SelectorStep, step: PathStep) => {
  if (wanted.id !== undefined && wanted.id !== unescapeName(step.id ?? "")) {
    return false;
  }
  if (wanted.nodeName && wanted.nodeName !== step.nodeName) {
    return false;
  }
  const classes = new Set(
    (step.classList ?? []).map((name) => unescapeName(name.toLowerCase()))
  );
  return (
    wanted.classList.every((name) => classes.has(name)) &&
    (wanted.nthChild === undefined || isAt(wanted.nthChild, step.nthChild))
  );
};

/** Follow a selector from the outermost ancestor of a node to the node. */
export const matchesPath = (
  path: readonly PathStep[],
  selector: readonly SelectorStep[] | undefined
) => {
  if (!selector) {
    return false;
  }
  let remaining = path.toReversed();
  for (const step of selector) {
    const candidates = step.isChild ? remaining.slice(0, 1) : remaining;
    const index = candidates.findIndex((candidate) => fits(step, candidate));
    if (index === -1) {
      return false;
    }
    remaining = remaining.slice(index + 1);
  }
  return true;
};

/** Selectors arrive as text. Anything else in the configuration never matches. */
export const readSelector = (value: Item) =>
  isString(value) ? parseSelector(value) : undefined;

/** The path of a node in the shape that events carry. */
export const describePath = (node: Node) =>
  nodePath(node).map((step) => ({ ...step }));
