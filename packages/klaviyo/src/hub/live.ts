import type { Child } from "@ownside/widget/dom";

import { nestedController } from "../forms/scope.js";
import { box } from "./parts.js";
import type { Source } from "./queries.js";

/** The state of data as text, to see whether a drawing would look different. */
const stateOf = (queries: Source[]) =>
  JSON.stringify(
    queries.map(({ data, error, status }) => [status, data, error?.message])
  );

const controls = "a[href],button,input,select,textarea,[tabindex]";

/** Replace what a part shows, and keep the focus on the same control. */
const redraw = (node: HTMLElement, children: Child[]) => {
  const at = [...node.querySelectorAll(controls)].indexOf(
    document.activeElement ?? node
  );
  node.replaceChildren(
    ...children.filter((child) => child !== null && child !== undefined)
  );
  if (at !== -1) {
    node
      .querySelectorAll<HTMLElement>(controls)
      .item(at)
      ?.focus({ preventScroll: true });
  }
};

/**
 * A part of the page that is drawn again when its data changes. The signal that the
 * drawing gets ends with it.
 */
export const live = (
  signal: AbortSignal,
  queries: Source[],
  draw: (signal: AbortSignal) => Child[]
) => {
  const node = box("k-contents");
  let controller = nestedController(signal);
  let shown: string | undefined;
  const update = () => {
    const state = stateOf(queries);
    if (signal.aborted || state === shown) {
      return;
    }
    shown = state;
    controller.abort();
    controller = nestedController(signal);
    redraw(node, draw(controller.signal));
  };
  for (const query of queries) {
    query.use(signal, update);
  }
  update();
  return node;
};
