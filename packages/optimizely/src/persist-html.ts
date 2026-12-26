import { randomId } from "@ownside/core/crypto";

import { isSelector } from "./observe.js";

const positions = {
  after: "afterend",
  before: "beforebegin",
  first_child: "afterbegin",
  last_child: "beforeend",
} as const;
export type Placement = keyof typeof positions;
const isPlacement = (value: string): value is Placement =>
  Object.hasOwn(positions, value);

/** The nodes that insertAdjacentHTML has just added. */
export const insertedNodes = (
  anchor: Element,
  position: InsertPosition,
  count: number
) => {
  const nodes: ChildNode[] = [];
  const forward = position === "afterend" || position === "afterbegin";
  const starts = {
    afterbegin: anchor.firstChild,
    afterend: anchor.nextSibling,
    beforebegin: anchor.previousSibling,
    beforeend: anchor.lastChild,
  };
  let node = starts[position];
  while (node && nodes.length < count) {
    nodes.push(node);
    node = forward ? node.nextSibling : node.previousSibling;
  }
  return forward ? nodes : nodes.toReversed();
};
export const parseHtml = (html: string) => {
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
};

const fail = (reason: string) => new Error(`persistHtml: ${reason}`);
const observed = { childList: true, subtree: true };
/** Add HTML beside an element, and add it again whenever the page removes it. */
export const persistHtml = (
  signal: AbortSignal,
  html: string,
  selector: string,
  placement = "before"
) => {
  if (!html) {
    throw fail("html must be a non-empty string");
  }
  if (!isSelector(selector)) {
    throw fail(`invalid CSS selector: ${selector}`);
  }
  if (!isPlacement(placement)) {
    const names = ["before", "after", "first_child", "last_child"];
    throw fail(`placement must be one of: ${names.join(", ")}`);
  }
  const position = positions[placement];
  const isBeside = placement === "before" || placement === "after";
  const anchor = document.querySelector(selector);
  if (!anchor) {
    throw fail(`no element found for selector "${selector}"`);
  }
  if (isBeside && !anchor.parentElement) {
    throw fail(
      `placement "${placement}" requires the anchor element to have a parent`
    );
  }
  if (signal.aborted) {
    return () => {
      // Nothing was added, because consent has ended.
    };
  }
  const content = parseHtml(html);
  const count = content.childNodes.length;
  if (!count) {
    throw fail("html produces no DOM nodes");
  }
  for (const child of content.children) {
    if (child instanceof HTMLElement || child instanceof SVGElement) {
      child.dataset["optlyPersistId"] = randomId();
    }
  }
  const insert = (target: Element) => {
    target.insertAdjacentHTML(position, content.innerHTML);
    return insertedNodes(target, position, count);
  };
  let nodes = insert(anchor);
  const remove = () => {
    for (const node of nodes) {
      node.remove();
    }
  };
  const observer = new MutationObserver((_records, self) => {
    const target = document.querySelector(selector);
    const isComplete = nodes.every((node) => node.isConnected);
    if (isComplete || !target || (isBeside && !target.parentElement)) {
      return;
    }
    self.disconnect();
    remove();
    nodes = insert(target);
    self.observe(document.documentElement, observed);
  });
  observer.observe(document.documentElement, observed);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return () => {
    observer.disconnect();
    remove();
  };
};
