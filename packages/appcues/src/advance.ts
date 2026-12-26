import { every } from "@ownside/core/client";
import { fieldsOf, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { findTarget } from "./locate.js";
import { isPress } from "./nodes.js";

export interface Advance {
  interaction: Fields;
  type: string;
}
const interval = 200;

/**
 * Wait for what moves a tour on without its button: an element that appears, or
 * an event on an element. Elements that the page replaces are followed.
 */
export const waitForAdvance = (
  signal: AbortSignal,
  condition: Value,
  task: (advance: Advance) => void
) => {
  const { params, type } = fieldsOf(condition);
  const { event, selector, selectors } = fieldsOf(params);
  const done = new AbortController();
  const active = AbortSignal.any([signal, done.signal]);
  const finish = (advance: Advance) => {
    if (!active.aborted) {
      done.abort();
      task(advance);
    }
  };
  if (type === "WAIT_FOR_ONE_ELEMENT") {
    const wanted = listOf(selectors);
    const look = () => {
      if (wanted.some((entry) => !("problem" in findTarget(entry)))) {
        finish({
          interaction: { category: "insertion", elements: selectors },
          type: "ui_modified",
        });
      }
    };
    every(active, interval, look);
    look();
    return;
  }
  if (type !== "WAIT_FOR_MOUSE_EVENT" || !isText(event)) {
    return;
  }
  let target: Element | undefined;
  let bound = new AbortController();
  const follow = () => {
    const found = findTarget(selector);
    const current = "problem" in found ? undefined : found;
    if (current === target || !current) {
      return;
    }
    bound.abort();
    bound = new AbortController();
    target = current;
    const options = { signal: AbortSignal.any([active, bound.signal]) };
    const advance = () =>
      finish({
        interaction: { category: "element", element: selector },
        type: event,
      });
    current.addEventListener(event, advance, options);
    current.addEventListener(
      "keydown",
      (pressed) => {
        // SAFETY: Browsers send `keydown` as a keyboard event.
        if (isPress(pressed as KeyboardEvent)) {
          advance();
        }
      },
      options
    );
  };
  every(active, interval, follow);
  follow();
};
