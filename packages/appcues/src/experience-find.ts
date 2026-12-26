import { every } from "@ownside/core/client";
import { fieldsOf, isPresent } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { attributeOf, tagOf } from "./elements.js";
import { selectorOf } from "./experience-types.js";
import { parentOf, queryDeep } from "./locate.js";

export const containerTag = "appcues-experience-container";
export const containerId = (id: string) => `appcues-container-${id}`;
export const contentAttribute = "data-appcues-container-id";
const pollInterval = 500;

const isContainer = (candidate: Node | null | undefined) =>
  candidate?.nodeName.toLowerCase() === containerTag;

const nth =
  /^(?:body\s(?:>?\s?))?(?<tag>[\da-z]+):nth-child\((?<index>\d+)\)(?<rest>.*)/iu;
/** Containers at the start of the page move its other elements. Leave them out of the count. */
const queryShifted = (selector: string): Element[] => {
  const { groups } = nth.exec(selector) ?? {};
  if (!groups || !isContainer(document.body.firstChild)) {
    return [];
  }
  const children = [...document.body.children];
  const own = children.slice(
    children.findLastIndex((item) => isContainer(item)) + 1
  );
  const found = own[Number(groups.index) - 1];
  if (found?.tagName.toLowerCase() !== groups.tag?.toLowerCase() || !found) {
    return [];
  }
  return groups.rest ? queryDeep(`* ${groups.rest}`, found) : [found];
};
const queryPage = (selector: string) => {
  try {
    const shifted = queryShifted(selector);
    return shifted.length > 0 ? shifted : queryDeep(selector);
  } catch {
    // The account wrote a selector that the browser does not know.
    return [];
  }
};
/** Find elements in the content of one step. */
export const queryContent = (
  root: ParentNode | undefined,
  stepId: string,
  selector: string
) => {
  try {
    const content = root?.querySelector(
      `[${contentAttribute}="${CSS.escape(containerId(stepId))}"]`
    );
    return content ? queryDeep(selector, content) : [];
  } catch {
    return [];
  }
};
/** Find elements in the page, or else in the content of the step. */
export const queryAll = (
  root: ParentNode | undefined,
  stepId: string,
  selector: string
) => {
  if (selector === "") {
    return [];
  }
  const found = queryPage(selector);
  return found.length > 0 ? found : queryContent(root, stepId, selector);
};

const plain = (text: Value) =>
  String(text ?? "")
    .replaceAll(/\r\n|\r|\n/gu, " ")
    .toLowerCase()
    .trim();
/** Apply the text and the position that an account chose besides the selector. */
export const withFilters = (found: Element[], target: Value) => {
  const { filters } = fieldsOf(target);
  if (!filters) {
    return found;
  }
  const { order, text } = fieldsOf(filters);
  const matching = text
    ? found.filter((item) => plain(item.textContent) === plain(text))
    : found;
  if (!isPresent(order)) {
    return matching;
  }
  const chosen = matching[Number(order)];
  return chosen ? [chosen] : [];
};

const modulus = 1_000_000_007;
/** The name Appcues gives to a target in its reports. */
export const targetId = (target: Value) => {
  const { order, text } = fieldsOf(fieldsOf(target).filters);
  const parts = [
    selectorOf(target),
    isPresent(order) ? `|o=${String(order)}` : "",
    text ? `|t=${String(text)}` : "",
  ];
  let sum = 0;
  for (const character of parts.join("")) {
    sum = (sum * 31 + (character.codePointAt(0) ?? 0)) % modulus;
  }
  return `t_${sum.toString(36)}`;
};

const ownTags = new Set([
  containerTag,
  "appcues-builder",
  "appcues-debugger",
  "appcues-test-banner",
]);
/** Tell whether a target belongs to Appcues content itself. */
export const isOwnContent = (target: Element) => {
  let item: Element | null = target;
  while (item) {
    if (
      ownTags.has(tagOf(item)) ||
      attributeOf(item, contentAttribute) !== null
    ) {
      return true;
    }
    item = parentOf(item);
  }
  return false;
};

/** Measure how long a target takes to appear. */
export const stopwatch = () => {
  let started: number | undefined;
  let waited = false;
  return {
    start() {
      if (started === undefined) {
        started = performance.now();
      } else {
        waited = true;
      }
    },
    take() {
      const time =
        started === undefined ? 0 : Math.round(performance.now() - started);
      const result = { resolutionTimeMs: Math.max(0, time), waited };
      started = undefined;
      waited = false;
      return result;
    },
  };
};

/** Run a task when the page changes. A slow check covers frames and shadow roots. */
export const watchPage = (signal: AbortSignal, task: () => void) => {
  const observer = new MutationObserver(task);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  every(signal, pollInterval, task);
};

type Find = () => Element[];
/** Wait until a target is on the page exactly once. It can be there already. */
export const whenInserted = (
  signal: AbortSignal,
  find: Find,
  task: (found: Element) => void
) => {
  const done = new AbortController();
  const active = AbortSignal.any([signal, done.signal]);
  const look = () => {
    const [found, ...others] = find();
    if (!active.aborted && found && others.length === 0) {
      done.abort();
      task(found);
    }
  };
  look();
  if (!active.aborted) {
    watchPage(active, look);
  }
};
/** Wait until a target leaves the page or another element takes its place. */
export const whenRemoved = (
  signal: AbortSignal,
  find: Find,
  task: () => void
) => {
  const [first] = find();
  const done = new AbortController();
  const active = AbortSignal.any([signal, done.signal]);
  watchPage(active, () => {
    if (!active.aborted && (find()[0] !== first || !first?.isConnected)) {
      done.abort();
      task();
    }
  });
};

/** The element with focus, also inside shadow roots. */
export const deepFocus = () => {
  let item = document.activeElement;
  while (item?.shadowRoot?.activeElement) {
    item = item.shadowRoot.activeElement;
  }
  return item;
};
export const containsDeep = (outer: Element, inner: Element | null) => {
  let item = inner;
  while (item) {
    if (item === outer) {
      return true;
    }
    item = parentOf(item);
  }
  return false;
};
