import type { Child } from "@ownside/widget/dom";

/** A part of the widget. Drawing it again changes only what is different. */
export interface Part {
  draw: () => void;
  node: HTMLElement;
}

/** Fill an element, and leave it alone while its inputs stay the same. */
export const redraws = (node: HTMLElement) => {
  let last: string | undefined;
  return <Inputs>(inputs: Inputs, children: () => Child[]) => {
    const key = JSON.stringify(inputs) ?? "";
    if (key === last) {
      return false;
    }
    last = key;
    node.replaceChildren(
      ...children().filter((child) => child !== null && child !== undefined)
    );
    return true;
  };
};
