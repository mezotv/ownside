import type { Fields } from "@ownside/core/values";

import type { FlowChild } from "./flow.js";
import { node, place } from "./nodes.js";
import type { Point } from "./tooltip.js";
import { topLayer } from "./tooltip.js";

const pixels = (value: number) => `${value}px`;
const pageSize = () => {
  const { clientHeight, clientWidth, scrollHeight, scrollWidth } =
    document.documentElement;
  return {
    height: Math.max(scrollHeight, clientHeight, window.innerHeight),
    width: Math.max(scrollWidth, clientWidth),
  };
};
const softEdge = 1500;

/** Four panels around the element, which also catch clicks. */
const solid = (child: FlowChild, point: Point, shade: string) => {
  const { data } = child;
  const across = Number(data.backdrop_solid_edge_x_padding || 0);
  const down = Number(data.backdrop_solid_edge_y_padding || 0);
  const radius = Number(data.backdrop_solid_edge_border_radius || 0);
  const { bottom, left, right, top } = point.found.box;
  const { height, width } = pageSize();
  const outer = {
    height: bottom - top + 2 * down,
    width: right - left + 2 * across,
  };
  const panel = (
    panelTop: number,
    panelLeft: number,
    panelWidth: number,
    panelHeight: number
  ) => {
    const created = node("div", { class: "apc-spotlight" });
    place(created, {
      background: shade,
      height: pixels(panelHeight),
      left: pixels(panelLeft),
      "pointer-events": "all",
      position: "absolute",
      top: pixels(panelTop),
      width: pixels(panelWidth),
    });
    return created;
  };
  const light = node("div", { class: "apc-spotlight" });
  place(light, {
    "border-radius": pixels(radius),
    "box-shadow": `0 0 0 2000px ${shade}`,
    height: pixels(outer.height),
    "pointer-events": "none",
    position: "relative",
    width: pixels(outer.width),
  });
  const cut = node("div", {}, light);
  place(cut, {
    height: pixels(outer.height),
    left: pixels(left - across),
    overflow: "hidden",
    "pointer-events": "none",
    position: "absolute",
    top: pixels(top - down),
    width: pixels(outer.width),
  });
  const created = node(
    "div",
    { class: "apc-solid-edge apc-sequential-backdrop" },
    cut,
    panel(0, 0, left - across, height),
    panel(0, right + across, width - (right + across), height),
    panel(0, left - across, outer.width, top - down),
    panel(bottom + down, left - across, outer.width, height - (bottom + down))
  );
  place(created, {
    height: pixels(height),
    left: "0",
    "pointer-events": "none",
    position: point.fixed ? "fixed" : "absolute",
    top: "0",
    width: pixels(width),
    "z-index": String(topLayer - 1000),
  });
  return created;
};

/** A light around the element that fades into the shade. */
const soft = (point: Point, opacity: number) => {
  const { bottom, left, right, top } = point.found.box;
  const shade = `rgb(0 0 0 / ${opacity})`;
  const light = node("div", {
    class: "apc-animated-backdrop apc-spotlight apc-sequential-backdrop",
  });
  place(light, {
    border: `${softEdge}px solid transparent`,
    "border-image": `radial-gradient(transparent 2%, ${shade} 28%) 49%`,
    "box-shadow": `0 0 0 2500px ${shade}`,
    "box-sizing": "border-box",
    height: pixels(bottom - top + 2 * softEdge),
    left: pixels(left - softEdge),
    "pointer-events": "none",
    position: "relative",
    top: pixels(top - softEdge),
    width: pixels(right - left + 2 * softEdge),
    "z-index": String(topLayer - 1000),
  });
  const created = node("div", {}, light);
  const { height, width } = pageSize();
  place(created, {
    height: pixels(height),
    left: "0",
    overflow: "hidden",
    "pointer-events": "none",
    position: point.fixed ? "fixed" : "absolute",
    top: "0",
    width: pixels(width),
    "z-index": String(topLayer - 1000),
  });
  return created;
};

/** Shade the page behind a tip. While it scrolls, the whole page is dark. */
export const drawBackdrop = (
  step: Fields,
  child: FlowChild,
  point: Point | undefined,
  isScrolling: boolean
) => {
  if (!step.backdrop) {
    return;
  }
  const opacity = Number(step.backdrop_solid_edge_opacity);
  const isSolid = Boolean(step.backdrop_solid_edge);
  const shade = `rgb(0 0 0 / ${opacity})`;
  if (isScrolling) {
    const created = node("div", {
      class: "apc-full-backdrop apc-sequential-backdrop",
    });
    place(created, {
      background: shade,
      height: "100vh",
      left: "0",
      "pointer-events": isSolid ? "all" : "none",
      position: "fixed",
      top: "0",
      width: "100vw",
      "z-index": String(topLayer),
    });
    return created;
  }
  if (!point?.isVisible) {
    return;
  }
  return isSolid ? solid(child, point, shade) : soft(point, opacity);
};
