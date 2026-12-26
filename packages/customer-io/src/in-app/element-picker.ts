import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import { create } from "./dom.js";

const highlight = "gist-pb-pick-highlight";
const invalid = "gist-pb-pick-error";
const isUnique = (selector: string) =>
  document.querySelectorAll(selector).length === 1;

/** Name one element and nothing else: its identifier, or a path to it. */
const describeElement = (picked: Element) => {
  const pickedId = memberOf(picked, "id");
  if (pickedId && isUnique(`#${CSS.escape(pickedId)}`)) {
    return pickedId;
  }
  const path: string[] = [];
  let current: Element | null = picked;
  while (current && current !== document.body) {
    const id = memberOf(current, "id");
    const own = id && `#${CSS.escape(id)}`;
    if (own && isUnique(own)) {
      path.unshift(own);
      break;
    }
    const tagName = memberOf(current, "tagName");
    const parent: Element | null = memberOf(current, "parentElement");
    const alike = [...(parent ? memberOf(parent, "children") : [])].filter(
      (sibling) => memberOf(sibling, "tagName") === tagName
    );
    const classes = [...memberOf(current, "classList")]
      .filter((name) => name !== highlight)
      .map((name) => `.${CSS.escape(name)}`);
    path.unshift(
      `${tagName.toLowerCase()}${classes.join("")}:nth-of-type(${alike.indexOf(current) + 1})`
    );
    if (isUnique(path.join(" > "))) {
      break;
    }
    current = parent;
  }
  const selector = path.join(" > ");
  return selector && isUnique(selector) ? selector : undefined;
};

/**
 * Let a marketer click the element that a message belongs to. Escape stops it, and
 * the result is then empty.
 */
export const pickElement = async (signal: AbortSignal, ignored: Element) => {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const done = new AbortController();
  const active = AbortSignal.any([done.signal, signal]);
  const cover = create("div", { className: "gist-pb-picker-overlay" });
  let marked: Element | null = null;
  const elementAt = ({ clientX, clientY }: MouseEvent) => {
    cover.style.pointerEvents = "none";
    const found = document.elementFromPoint(clientX, clientY);
    cover.style.pointerEvents = "";
    return found;
  };
  const mark = (next: Element | null) => {
    if (marked) {
      memberOf(marked, "classList").remove(highlight, invalid);
    }
    marked = next;
    if (marked) {
      memberOf(marked, "classList").add(highlight);
    }
  };
  cover.addEventListener("mousemove", (event) => mark(elementAt(event)));
  cover.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const picked = elementAt(event);
    if (!picked) {
      return;
    }
    mark(picked);
    const selector = ignored.contains(picked)
      ? undefined
      : describeElement(picked);
    if (selector) {
      resolve(selector);
      return;
    }
    const classes = memberOf(picked, "classList");
    classes.add(invalid);
    later(active, 800, () => classes.remove(invalid));
  });
  document.addEventListener(
    "keydown",
    ({ key }) => {
      if (key === "Escape") {
        resolve(null);
      }
    },
    { signal: active }
  );
  signal.addEventListener("abort", () => resolve(null), {
    once: true,
    signal: active,
  });
  document.body.append(cover);
  const selector = await promise;
  done.abort();
  mark(null);
  cover.remove();
  return selector;
};
