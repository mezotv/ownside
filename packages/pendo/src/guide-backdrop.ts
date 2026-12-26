import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFlag, isPresent } from "@ownside/core/values";

import type { Config } from "./config.js";
import { isKnownProperty } from "./guide-nodes.js";
import { setStyles } from "./guide-styles.js";
import type { Step } from "./guide-types.js";
import { at, fieldsAt, textAt } from "./paths.js";
import { findAll } from "./selectors.js";
import { boxOf, isVisible } from "./visibility.js";

const sides = ["top", "left", "bottom", "right"] as const;
const ownStyles = new Set([
  "bottom",
  "height",
  "left",
  "right",
  "top",
  "width",
]);
/** The parts of the page that stay usable while a step dims the rest. */
export const highlighted = (step: Step): Element[] => {
  const { target } = step;
  if (
    !at(step.attributes, "blockOutUI.enabled") ||
    !target ||
    target === document.body
  ) {
    return [];
  }
  const more = (textAt(step.attributes, "blockOutUI.additionalElements") ?? "")
    .replaceAll(/\s/gu, "")
    .split(",")
    .filter(Boolean);
  return [target, ...more.flatMap((selector) => findAll(selector))];
};
const regionsFor = (step: Step) => {
  const boxes = highlighted(step)
    .filter((element) => isVisible(element))
    .map((element) => boxOf(element));
  const padding = fieldsAt(step.attributes, "blockOutUI.padding");
  const pad = (name: string) => Number(padding[name]) || 0;
  const isEmpty = boxes.length === 0;
  const box = {
    bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
    left: Math.min(...boxes.map(({ left }) => left)),
    right: Math.max(...boxes.map(({ right }) => right)),
    top: Math.min(...boxes.map(({ top }) => top)),
  };
  const left = isEmpty ? 0 : box.left - pad("left");
  const top = isEmpty ? 0 : box.top - pad("top");
  const width = isEmpty
    ? pad("left") + pad("right")
    : box.right - box.left + pad("left") + pad("right");
  const height = isEmpty
    ? pad("top") + pad("bottom")
    : box.bottom - box.top + pad("top") + pad("bottom");
  return {
    bottom: { bottom: 0, left, top: top + height, width },
    left: { bottom: 0, left: 0, top: 0, width: left },
    right: { bottom: 0, left: left + width, right: 0, top: 0 },
    top: { height: Math.max(top, 0), left, top: 0, width },
  };
};
/** Dim the page around the target of a step with four regions. */
export const buildBackdrop = (step: Step, node: Fields, config: Config) => {
  if (document.querySelector("._pendo-guide-backdrop_")) {
    return;
  }
  const backdrop = document.createElement("div");
  backdrop.id = "pendo-backdrop";
  backdrop.className = "_pendo-guide-backdrop_";
  const properties = fieldsOf(node.props);
  const styles = Object.fromEntries(
    Object.entries({
      ...fieldsOf(properties.style),
      ...(step.isDark && fieldsAt(node, "darkModeProps.style")),
    }).filter(([name]) => !ownStyles.has(name))
  );
  const regions = regionsFor(step);
  for (const [index, side] of sides.entries()) {
    const region = document.createElement("div");
    region.className = `pendo-backdrop-region-${side}`;
    setStyles(
      region,
      { ...regions[side], position: "fixed", "z-index": 10_000 },
      config
    );
    region.setAttribute("pendo-region", side);
    for (const [name, value] of Object.entries(properties)) {
      if (name === "style") {
        setStyles(region, styles, config);
      } else if (name === "class") {
        region.classList.add(...String(value).split(/\s+/u).filter(Boolean));
      } else if (isKnownProperty(name) && isPresent(value) && value !== false) {
        const text = isFlag(value) ? "true" : String(value);
        region.setAttribute(name, name === "id" ? `${text}-${index}` : text);
      }
    }
    backdrop.append(region);
  }
  return backdrop;
};
export const moveBackdrop = (step: Step, base: HTMLElement) => {
  if (!at(step.attributes, "blockOutUI.enabled")) {
    return;
  }
  const regions = regionsFor(step);
  for (const side of sides) {
    const region = base.querySelector<HTMLElement>(`[pendo-region="${side}"]`);
    if (region) {
      setStyles(region, regions[side]);
    }
  }
};
/** Take the page around a step away from assistive technology, and give it back. */
export const hideOutside = (
  base: HTMLElement,
  kept: Element[],
  isInert: boolean
) => {
  const name = isInert ? "inert" : "aria-hidden";
  const hidden: Element[] = [];
  for (
    let node: Element | null = base;
    node && node !== document.body;
    node = memberOf(node, "parentElement")
  ) {
    const holder: ParentNode | null = memberOf(node, "parentNode");
    for (const sibling of holder ? memberOf(holder, "children") : []) {
      const isFree =
        sibling !== node &&
        !["script", "style"].includes(memberOf(sibling, "localName")) &&
        !memberOf(sibling, "hasAttribute").call(sibling, name) &&
        !kept.some((element) =>
          memberOf(sibling, "contains").call(sibling, element)
        );
      if (isFree) {
        memberOf(sibling, "setAttribute").call(sibling, name, "true");
        hidden.push(sibling);
      }
    }
  }
  return () => {
    for (const element of hidden) {
      memberOf(element, "removeAttribute").call(element, name);
    }
  };
};
