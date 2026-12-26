import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { isPresent, numberOf, textOf } from "@ownside/core/values";

import type { FlowChild } from "./flow.js";
import type { Position } from "./locate.js";
import { isUncovered } from "./locate.js";
import { markHeading, readMarkup, wireLinks } from "./markup.js";
import type { LinkActions } from "./markup.js";
import {
  drawing,
  fillFrame,
  frameNode,
  nextFrame,
  node,
  onPress,
  place,
} from "./nodes.js";
import { tooltipSheet } from "./sheets.js";

export const topLayer = 2_147_483_647;
const beaconSize = 24;

/** Where a beacon belongs, and what it points at. */
export interface Point {
  fixed: boolean;
  found: Position;
  isVisible: boolean;
  layer: string;
  x: number;
  y: number;
  /** The quarter of the window, from 0 to 3. */
  column: number;
  row: number;
}
const quarter = (value: number, size: number) =>
  Math.floor(Math.min(Math.max(value, 0), size - 1) / (size / 4));
export const pointOf = (child: FlowChild, found: Position): Point => {
  const across = Number(child.data.offset_x_percentage);
  const down = Number(child.data.offset_y_percentage);
  const { box, frame, padding, view, visibleBox } = found;
  const x = across * (box.right - box.left);
  const y = down * (box.bottom - box.top);
  const scroll = frame ? window : { scrollX: 0, scrollY: 0 };
  return {
    column: quarter(visibleBox.left + x, view.width),
    fixed: found.fixed,
    found,
    isVisible: isUncovered(found.element, across, down),
    layer: found.layer,
    row: quarter(visibleBox.top + y, view.height),
    x: box.left + x + padding.left + scroll.scrollX,
    y: box.top + y + padding.top + scroll.scrollY,
  };
};

export const layerOf = (child: FlowChild, point: Point, backdrop: boolean) => {
  if (backdrop) {
    return String(topLayer - 1);
  }
  const chosen = child.data.z_index_override;
  if (chosen) {
    return String(chosen);
  }
  return !point.fixed && (point.layer === "auto" || point.layer === "")
    ? String(topLayer - 1)
    : point.layer;
};

const alignmentOf = (child: FlowChild, { column, row }: Point) => {
  const chosen = textOf(child.data.tooltip_alignment);
  if (chosen) {
    return chosen;
  }
  const sides = ["-right", "", "", "-left"];
  return `${row > 1 ? "top" : "bottom"}${sides[column] ?? ""}`;
};
/** The corner of the tooltip, so that its arrow meets the beacon. */
const cornerOf = (
  alignment: string,
  { x, y }: Point,
  { height, width }: { height: number; width: number }
) => {
  const [side = "", end = ""] = alignment.split("-");
  const half = beaconSize / 2;
  const left = new Map([
    ["bottom", x + half - width / 2],
    ["bottom-left", x - width + half + beaconSize],
    ["bottom-right", x - half],
    ["left", x - width],
    ["right", x + beaconSize],
    ["top", x + half - width / 2],
    ["top-left", x - width + half + beaconSize],
    ["top-right", x - half],
  ]);
  const middle = y - (height - beaconSize - 3) / 2;
  const top = new Map([
    ["bottom", y + beaconSize],
    ["left", middle],
    ["left-bottom", y - half + 3],
    ["left-top", y - height + half + beaconSize],
    ["right", middle],
    ["right-bottom", y - half + 3],
    ["right-top", y - height + half + beaconSize],
    ["top", y - height],
  ]);
  const key = `${side}-${end}`;
  return {
    left: left.get(key) ?? left.get(side) ?? 0,
    top: top.get(key) ?? top.get(side) ?? 0,
  };
};

const plus = [
  "M9.8 9.7v1a.8.8 0 0 1-1.6 0V9.1c0-.4.3-.7.7-.8 1.8-.3 2.5-.9 2.5-1.7C11.4 5.8 10.3 5 9 5S6.7 5.7 6.6 6.5a.8.8 0 0 1-1.6-.2C5.2 4.6 6.9 3.4 9 3.4c2.3 0 4.1 1.4 4.1 3.2 0 1.6-1.1 2.7-3.3 3.1z",
  "M9 14.7a.8.8 0 1 1 0-1.6.8.8 0 0 1 0 1.6z",
];
const questionBeacon = (color: string) => [
  drawing(
    "g",
    {
      fill: "none",
      "fill-rule": "evenodd",
      stroke: "none",
      transform: "translate(3, 3)",
    },
    drawing("circle", { cx: "9", cy: "9", fill: color, r: "9" }),
    ...plus.map((path) => drawing("path", { d: path, fill: "#fff" }))
  ),
];
const roundBeacon = (color: string, animation: string) => [
  drawing(
    "g",
    { fill: "none", "fill-rule": "evenodd", stroke: "none" },
    drawing("circle", {
      class: "beacon-inner",
      cx: "12",
      cy: "12",
      fill: color,
      r: "6",
    }),
    drawing("circle", {
      class: `beacon-outer ${animation}`,
      cx: "12",
      cy: "12",
      r: "11",
      stroke: color,
      "stroke-width": "2",
    })
  ),
];
/** The mark on the page that a tooltip belongs to. */
export const createBeacon = (step: Fields, styling: Fields) => {
  const color = textOf(styling.globalBeaconColor) || "#FF765C";
  const style =
    textOf(step.beacon_style) || textOf(styling.globalBeaconStyle) || "hotspot";
  const animation =
    textOf(styling.globalHotspotAnimation) || "hotspot-animation-none";
  const content =
    style === "question"
      ? questionBeacon(color)
      : roundBeacon(color, animation);
  const drawn = drawing(
    "svg",
    {
      class: "beacon",
      height: `${beaconSize}px`,
      viewBox: "0 0 24 24",
      width: `${beaconSize}px`,
    },
    ...content
  );
  if (style === "hidden") {
    place(drawn, { visibility: "hidden" });
  }
  return {
    isHidden: style === "hidden",
    node: node("div", { class: "beacon-container", tabindex: 0 }, drawn),
    setLayer: (layer: string) => place(drawn, { "z-index": layer }),
  };
};

export interface TooltipOptions {
  actions: LinkActions;
  /** The text of the button below the content, if it has one. */
  button?: string | undefined;
  child: FlowChild;
  isLegacy: boolean;
  isModal: boolean;
  onButton: (event: Event) => void;
  onReady: (target: Document) => void;
  onResize: () => void;
  onSkip: () => void;
  signal: AbortSignal;
  skip: "exit-symbol" | "text" | undefined;
  theme: string;
}
const skipText = "Hide these tips";
/** Room that the frame gets on top of its content, in pixels. */
const spare = 2;

/** A tooltip in its own frame. */
export const createTooltip = ({
  actions,
  button,
  child,
  isLegacy,
  isModal,
  onButton,
  onReady,
  onResize,
  onSkip,
  signal,
  skip,
  theme,
}: TooltipOptions) => {
  const { content, rules } = readMarkup(child.html);
  markHeading(content);
  wireLinks(content, actions);
  const exit =
    skip === "exit-symbol"
      ? node(
          "div",
          {
            "aria-label": "Close tooltip",
            class: "exit-tooltip-container",
            role: "button",
            tabindex: 0,
          },
          node("a", { "aria-hidden": "true", class: "exit-tooltip" }, "×")
        )
      : null;
  const written = textOf(child.data.skip_text);
  const hide = node(
    "small",
    {
      "aria-label": written || skipText,
      class: "text-muted appcues-skip",
      role: "button",
      tabindex: 0,
    },
    node("span", { "aria-hidden": "true" }, "⊘ "),
    written ? readMarkup(written).content : skipText
  );
  for (const item of [exit, hide]) {
    if (item) {
      onPress(item, onSkip);
    }
  }
  const next = button
    ? node(
        "a",
        {
          class: "appcues-button appcues-button-success",
          role: "button",
          tabindex: 0,
        },
        readMarkup(button).content
      )
    : null;
  if (next) {
    onPress(next, onButton);
  }
  const footer =
    isLegacy && (skip === "text" || button)
      ? node(
          "div",
          { class: "panel-content panel-content-actions" },
          skip === "text"
            ? node("div", { class: "appcues-actions-left" }, hide)
            : null,
          node("div", { class: "appcues-actions-right" }, next)
        )
      : null;
  const arrow = node(
    "div",
    { class: "content" },
    node(
      "div",
      { class: "panel panel-default" },
      node("div", { class: "panel-content" }, exit, content),
      footer
    )
  );
  const box = node(
    "div",
    {
      "aria-label": "Tooltip",
      "aria-labelledby": "pattern-title",
      "aria-modal": isModal ? "" : null,
      class: "tooltip",
      role: "dialog",
      tabindex: -1,
    },
    arrow
  );
  const frame = frameNode({ class: "appcues-tooltip-container" });
  const size = { height: 0, width: 0 };
  // The box fills its frame, so each time the frame gets a little wider.
  const measure = () => {
    const { height, width } = box.getBoundingClientRect();
    if (height > 0) {
      size.height = Math.ceil(height) + spare;
      size.width = Math.ceil(width) + spare;
      onResize();
    }
  };
  const measureTwice = () => {
    measure();
    place(frame, { height: `${size.height}px`, width: `${size.width}px` });
    measure();
  };
  /** Measure after the next frames, and again when late styles have arrived. */
  const settle = () => {
    nextFrame(signal, () =>
      nextFrame(signal, () => {
        measureTwice();
        later(signal, 200, measureTwice);
      })
    );
  };
  fillFrame(frame, [tooltipSheet, theme, rules], [box], (target) => {
    for (const image of target.images) {
      image.addEventListener("load", measure, { signal });
    }
    settle();
    onReady(target);
  });
  let shown: string | undefined;
  return {
    box,
    frame,
    measure,
    place(point: Point, layer: string) {
      const alignment = alignmentOf(child, point);
      if (alignment !== shown) {
        if (shown) {
          frame.classList.remove(`align-${shown}`);
          arrow.classList.remove(`content-${shown}`);
        }
        frame.classList.add(`align-${alignment}`);
        arrow.classList.add(`content-${alignment}`);
        shown = alignment;
      }
      const { left, top } = cornerOf(alignment, point, size);
      const number = numberOf(Number(layer));
      place(frame, {
        height: `${size.height}px`,
        left: `${left}px`,
        position: point.fixed ? "fixed" : "absolute",
        top: `${top}px`,
        width: `${size.width}px`,
        "z-index":
          isPresent(number) && layer !== "" ? String(number + 1) : layer,
      });
    },
    /** The tooltip moved up in the list, which loads its frame again. */
    reload(anew: boolean) {
      if (anew) {
        size.width = 0;
        place(frame, { width: "0px" });
      } else {
        measure();
      }
      settle();
    },
  };
};
export type Tooltip = ReturnType<typeof createTooltip>;
