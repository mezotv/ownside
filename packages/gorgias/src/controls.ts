import { element } from "@ownside/widget/dom";

/** A button that carries out one step of a page. */
export const button = (
  label: string,
  className: string,
  onPress: () => void,
  name?: string
) => {
  const node = element(
    "button",
    { "aria-label": name, class: className, type: "button" },
    label
  );
  node.addEventListener("click", onPress);
  return node;
};

/** Names and values, one pair per line. Pairs without a value are left out. */
export const details = (pairs: readonly (readonly [string, string])[]) =>
  element(
    "dl",
    {},
    ...pairs
      .filter(([, value]) => value)
      .flatMap(([name, value]) => [
        element("dt", {}, name),
        element("dd", {}, value),
      ])
  );
