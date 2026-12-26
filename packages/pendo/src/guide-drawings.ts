import type { Fields } from "@ownside/core/values";

import { textAt, at } from "./paths.js";

const namespace = "http://www.w3.org/2000/svg";
const draw = (name: string, attributes: Record<string, number | string>) => {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) {
    node.setAttribute(key, String(value));
  }
  return node;
};
/** The circle of a task list. It fills up, and turns into a check mark at the end. */
export const progressCircle = (node: Fields, isDark: boolean) => {
  const colorOf = (part: string) =>
    (isDark && textAt(node, `darkModeSvgAttributes.${part}.stroke`)) ||
    textAt(node, `svgAttributes.${part}.stroke`) ||
    "";
  const done =
    Number(at(node, "svgAttributes.fillCircle.percentComplete")) || 0;
  if (done >= 100) {
    const mark = draw("svg", {
      "aria-hidden": "true",
      class: "pendo-progress-circle-fill",
      fill: "none",
      focusable: "false",
      stroke: colorOf("fillCircle"),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": 3,
      viewBox: "0 0 24 24",
    });
    mark.append(
      draw("path", { d: "M22 11.08V12a10 10 0 1 1-5.93-9.14" }),
      draw("polyline", { points: "22 4 12 14.01 9 11.01" })
    );
    return mark;
  }
  // With this radius the outline is 100 units long, so that dashes are percents.
  const usual = {
    cx: 20,
    cy: 20,
    fill: "none",
    r: 100 / (2 * Math.PI),
    "stroke-linecap": "round",
    "stroke-width": "6px",
  };
  const circle = draw("svg", {
    "aria-hidden": "true",
    focusable: "false",
    preserveAspectRatio: "xMidYMid",
    version: "1.1",
    viewBox: "0 0 40 40",
  });
  circle.append(
    draw("circle", {
      ...usual,
      class: "pendo-progress-circle-background",
      stroke: colorOf("backgroundCircle"),
    }),
    draw("circle", {
      ...usual,
      class: "pendo-progress-circle-fill",
      transform: "rotate(-90 20 20)",
      ...(done > 0
        ? { stroke: colorOf("fillCircle"), "stroke-dasharray": `${done},100` }
        : { "stroke-width": "0px" }),
    })
  );
  return circle;
};
