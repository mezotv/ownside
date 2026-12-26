import { isTag } from "@ownside/replay/dom";

import {
  attributeOf,
  childrenOf,
  isElement,
  nameOf,
  outerNode,
  shadowOf,
} from "./dom.js";
import type { Mirror } from "./mirror.js";
import type { PathStep } from "./selectors.js";

const cursors = new Set([
  "context-menu",
  "help",
  "pointer",
  "zoom-in",
  "zoom-out",
]);
const tags = new Set([
  "a",
  "button",
  "details",
  "dialog",
  "input",
  "menu",
  "summary",
]);
const roles = new Set([
  "button",
  "checkbox",
  "combobox",
  "grid",
  "link",
  "listbox",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "progressbar",
  "radio",
  "radiogroup",
  "scrollbar",
  "searchbox",
  "separator",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "tablist",
  "tabpanel",
  "textbox",
  "tree",
  "treegrid",
  "treeitem",
]);
/** Values of aria-current that mark the place where the visitor already is. */
const currentValues = new Set([
  "date",
  "location",
  "page",
  "step",
  "time",
  "true",
]);
const linkNames = new Set(["a", "area"]);
const buttonTypes = new Set(["button", "reset", "submit"]);

const opensElsewhere = (element: Element, path: readonly PathStep[]) => {
  if (!path.some(({ nodeName }) => linkNames.has(nodeName))) {
    return false;
  }
  let current: Node | null = element;
  while (current) {
    if (isElement(current) && linkNames.has(nameOf(current).toLowerCase())) {
      const target = attributeOf(current, "target");
      return target !== null && target !== "_self";
    }
    current = outerNode(current);
  }
  return false;
};
/** Key combinations that open a link in a new tab or window. */
const isModified = ({ altKey, ctrlKey, metaKey }: MouseEvent) =>
  !altKey &&
  ((ctrlKey && !metaKey) ||
    (metaKey && !ctrlKey && navigator.platform.includes("Mac")));
const isActive = (element: Element) => {
  const className = attributeOf(element, "class") ?? "";
  return (
    ["aria-checked", "aria-pressed", "aria-selected"].some(
      (name) => attributeOf(element, name) === "true"
    ) ||
    currentValues.has(attributeOf(element, "aria-current") ?? "") ||
    (!(element instanceof SVGElement) &&
      (className.includes("active") || className.includes("selected")))
  );
};
const leavesPage = (element: Element) => {
  const href = attributeOf(element, "href");
  if (!href) {
    return false;
  }
  const link = document.createElement("a");
  link.href = href;
  return !["", ":", "http:", "https:"].includes(link.protocol);
};

/** Whether a click on this element should change something on the page. */
export const isClickable = (
  node: Node,
  path: readonly PathStep[],
  event: MouseEvent | undefined
) => {
  if (
    !isElement(node) ||
    leavesPage(node) ||
    opensElsewhere(node, path) ||
    (event && isModified(event)) ||
    attributeOf(node, "aria-disabled") === "true" ||
    isActive(node)
  ) {
    return false;
  }
  const name = nameOf(node).toLowerCase();
  if (name === "select" || name === "option") {
    return false;
  }
  return (
    tags.has(name) ||
    cursors.has(window.getComputedStyle(node).cursor) ||
    roles.has(attributeOf(node, "role") ?? "")
  );
};

/** Read the recorded text of an element, including slots and shadow roots. */
export const visibleText = (node: Node, mirror: Mirror): string => {
  const entry = mirror.get(node);
  if (!entry || entry.isTainted) {
    return "";
  }
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.nodeValue ?? "";
    return text.trim() ? text.replaceAll(/\s+/gu, " ") : "";
  }
  if (isTag(node, "br")) {
    return "\n";
  }
  const read = (nodes: Iterable<Node>) =>
    [...nodes].map((child) => visibleText(child, mirror)).join("");
  if (isTag(node, "slot")) {
    const assigned = node.assignedNodes();
    if (assigned.length > 0) {
      return read(assigned);
    }
  }
  const root = isElement(node) ? shadowOf(node) : null;
  if (root) {
    return visibleText(root, mirror);
  }
  if (isTag(node, "input") && node.value && buttonTypes.has(node.type)) {
    return node.value.replaceAll(/\s+/gu, " ").trim();
  }
  return read(childrenOf(node));
};
