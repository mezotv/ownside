import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { nextNumber } from "../../forms/ids.js";
import { nestedController } from "../../forms/scope.js";
import type { PageContext } from "../context.js";
import { box, hidden, inline } from "../parts.js";
import type { Query } from "../queries.js";

/** Something to look at while a query has no answer. It is drawn only once after that. */
export const whenReady = (
  { signal }: PageContext,
  query: Query,
  waiting: () => Child[],
  draw: () => Child[]
) => {
  const node = box("k-contents");
  const own = nestedController(signal);
  const put = (children: Child[]) =>
    node.replaceChildren(
      ...children.filter((child) => child !== null && child !== undefined)
    );
  const look = () => {
    if (query.status === "loading") {
      return false;
    }
    own.abort();
    put(draw());
    return true;
  };
  query.use(own.signal, look);
  if (!own.signal.aborted && !look()) {
    put(waiting());
  }
  return node;
};

/** Do something with a button that rests until the work is done. */
export const holding = async (
  button: HTMLElement,
  signal: AbortSignal,
  work: () => Promise<void>
) => {
  button.toggleAttribute("disabled", true);
  button.setAttribute("aria-busy", "true");
  try {
    await work();
  } finally {
    if (!signal.aborted) {
      button.toggleAttribute("disabled", false);
      button.removeAttribute("aria-busy");
    }
  }
};

/** Shorthand for a button whose work can take a while. */
export const whileBusy =
  (signal: AbortSignal, work: () => Promise<void>) =>
  ({ currentTarget }: Event) => {
    if (currentTarget instanceof HTMLElement) {
      void holding(currentTarget, signal, work);
    }
  };

export const input = (
  attributes: Record<string, string | number | boolean | undefined>
) => element("input", { class: "kl-hub-input", ...attributes });

/** A field with its name above it. */
export const field = (text: string, control: HTMLElement, ...more: Child[]) => {
  control.id ||= `k-field-${nextNumber()}`;
  return box(
    "k-labeled",
    inline("small", element("label", { for: control.id }, text), {
      className: "k-strong",
    }),
    control,
    ...more
  );
};

/** A line that says what is wrong. Without a text it takes no room. */
export const createProblem = () => {
  const node = box("k-problem");
  return {
    node,
    write(text?: string) {
      node.replaceChildren(
        ...(text
          ? [
              element(
                "p",
                {
                  class: "kl-hub-text kl-hub-p kl-hub-p-small k-negative",
                },
                text
              ),
            ]
          : [])
      );
    },
  };
};

export const speak = (text: string) => {
  const node = hidden(text);
  node.setAttribute("aria-live", "polite");
  return node;
};
