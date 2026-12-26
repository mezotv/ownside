import type { Value } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";

import { nestedController } from "../../forms/scope.js";
import type { Hub } from "../context.js";

/** Fill an element, and fill it again when somebody logs in or out. */
export const fillForPerson = (
  { session }: Hub,
  node: HTMLElement,
  signal: AbortSignal,
  draw: (signal: AbortSignal) => Child
) => {
  let controller = nestedController(signal);
  const update = () => {
    controller.abort();
    controller = nestedController(signal);
    const child = draw(controller.signal);
    node.replaceChildren(...(child ? [child] : []));
  };
  session.onChange(signal, update);
  update();
};

const places = new Map([
  ["LEFT", "start"],
  ["RIGHT", "end"],
]);
/** Where a merchant wants the buttons, in the words of a style. */
export const placeOf = (alignment: Value) =>
  places.get(String(alignment)) ?? "center";
