import { css } from "./guide-dom.js";
import type { Styles } from "./guide-dom.js";

const systemFont =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const ink = "#1a1a1a";
export const border = "#E0E0E0";
export const thinBorder = "border:1px solid";

/** Where a guide sits, and how the button of a persistent one is turned to the edge. */
export interface Placement {
  overlay: Styles;
  toggle: Styles;
}
const turned = (side: "left" | "right", top: string) =>
  css(
    `top:${top};${side}:0px;transform:rotate(${side === "left" ? 90 : 270}deg);transform-origin:${side} bottom`
  );
const bottomLeft: Placement = {
  overlay: css("left:0px;bottom:0px;padding:0 0 30px 37px"),
  toggle: turned("left", "65%"),
};
const placements: ReadonlyMap<string, Placement> = new Map([
  ["bottom_left", bottomLeft],
  [
    "bottom_right",
    {
      overlay: css("right:0px;bottom:0px;padding:0 37px 30px 0"),
      toggle: turned("right", "65%"),
    },
  ],
  [
    "top_left",
    {
      overlay: css("left:0px;top:0px;padding:30px 0 0 37px"),
      toggle: turned("left", "15%"),
    },
  ],
  [
    "top_right",
    {
      overlay: css("right:0px;top:0px;padding:30px 37px 0 0"),
      toggle: turned("right", "15%"),
    },
  ],
]);
export const placementOf = (name: string) => placements.get(name) ?? bottomLeft;

const overlay = `position:fixed;display:flex;box-sizing:border-box;font-size:11px;font-family:${systemFont};z-index:9999;max-height:100%;pointer-events:none`;
export const overlayStyles = {
  desktop: css(overlay),
  mobile: css(
    `${overlay};width:100%;max-width:100%;padding:20px 10px;z-index:2147485000`
  ),
};

/** Shared parts of every card. */
export const card = {
  action: css(
    "flex:1;padding:.55em 1.2em;background:#26293F;border:none;line-height:normal;color:#FFFFFF;font-size:1.27em;cursor:pointer"
  ),
  actions: css("display:flex;gap:.6em;align-items:center;margin-top:.8em"),
  back: css(
    `padding:.55em 1.2em;background:none;border:1px solid ${border};color:#333;font-size:1.27em;line-height:normal;cursor:pointer;white-space:nowrap`
  ),
  bar: css("height:4px;width:100%"),
  barValue: css("height:100%;transition:width 0.4s"),
  body: css("padding:1.25em 1.82em 1.82em"),
  close: css(
    `background:none;border:none;color:${ink};padding:0px;margin:0px;font-size:inherit;line-height:0;cursor:pointer;flex-shrink:0;display:flex;align-items:center;justify-content:center`
  ),
  closeIcon: css("font-size:1em;display:block"),
  content: css("padding-bottom:0.75em"),
  description: css(
    `color:${ink};opacity:0.5;font-size:1.27em;line-height:1.4;white-space:pre-wrap;word-wrap:break-word`
  ),
  frame: css(
    "display:flex;flex-direction:column;width:32em;font-size:1em;background-color:#FFFFFF;color:#000;box-shadow:0px 6px 10px rgba(101, 101, 101, 0.25);border-radius:8px;box-sizing:border-box;overflow:hidden;pointer-events:auto"
  ),
  header: css(
    "display:flex;align-items:center;justify-content:flex-end;padding:1em 1.82em .6em"
  ),
  heading: css("margin-bottom:1.25em"),
  hint: css("font-size:1em;color:#666666"),
  link: css("color:#1642DD;text-decoration:underline;word-break:break-all"),
  percentage: css("font-size:.9em;color:#000;opacity:0.5;white-space:nowrap"),
  step: css("height:6px;flex:1;border-radius:3px;transition:background 0.3s"),
  steps: css("display:flex;align-items:center;gap:.3em;flex:1"),
  title: css(
    `font-style:normal;font-weight:600;color:${ink};font-size:1.64em;line-height:1.4;word-wrap:break-word;white-space:pre-wrap;overflow:auto`
  ),
};

const area = `width:100%;box-sizing:border-box;resize:none;height:5.4em;min-height:2em;border:1px solid;margin-bottom:0.35em;font-family:inherit;font-size:1.27em;padding:1em;color:${ink};outline:none`;
export const text = {
  area: css(area),
  count: css("font-size:1em;color:#666666;align-self:stretch;text-align:right"),
  readOnlyArea: css(`${area};background-color:#f2f2f2;color:#C2C2C2`),
};
export const choice = {
  dot: css(
    "position:absolute;top:50%;left:50%;transform:translate(-50%, -50%);width:0.55em;height:0.55em;border-radius:50%"
  ),
  label: css(
    "width:100%;font-size:1.27em;display:flex;flex-direction:column;gap:.35em"
  ),
  list: css("display:flex;flex-direction:column;gap:.6em;margin-bottom:0.5em"),
  mark: css(
    "width:1.27em;height:1.27em;border:2px solid;display:flex;align-items:center;justify-content:center;flex-shrink:0;position:relative;transition:border-color 0.15s ease, background 0.15s ease;box-sizing:border-box"
  ),
  option: css(
    "display:flex;align-items:center;gap:.6em;padding:.75em .85em;cursor:pointer;border:1px solid"
  ),
  other: (radius: number) =>
    css(
      `width:100%;padding:.55em .65em;border-radius:${radius}px;border:1px solid ${border};font-size:1em;line-height:1.4;font-family:inherit;color:${ink};background-color:#FFFFFF;outline:none;box-sizing:border-box`
    ),
  problem: css("color:#B42318;font-size:.9em"),
};
const row =
  "display:flex;align-items:center;gap:.6em;padding:.6em .8em;border-radius:6px;border:1px solid;margin-bottom:.5em;background:#fff;transition:box-shadow 0.15s, border-color 0.15s;user-select:none";
export const ranking = {
  dragged: css(`${row};box-shadow:0 4px 16px rgba(0,0,0,0.18)`),
  handle: css(
    "cursor:grab;color:#999;font-size:1.45em;line-height:1;touch-action:none;padding:0 .2em"
  ),
  label: css("flex:1;font-size:1.27em;line-height:1.4;word-wrap:break-word"),
  list: css("display:flex;flex-direction:column;gap:0;margin-bottom:0.5em"),
  position: css(
    "font-weight:600;font-size:1.27em;color:#595E5E;min-width:1.5em;text-align:center"
  ),
  row: css(row),
  target: css(`${row};border:1px dashed`),
};
export const rating = {
  icon: css(
    "background:none;border:none;padding:0;cursor:pointer;line-height:1"
  ),
  icons: css(
    "display:flex;align-items:center;justify-content:center;min-height:calc(3.81em + 2px);gap:0.5rem;margin-bottom:0.5em"
  ),
  labels: css(
    "font-size:1em;color:#666666;display:flex;justify-content:space-between;gap:0.5rem"
  ),
  number: css(
    `background:none;color:#222224;font-size:1.27em;border-top:none;border-bottom:none;border-left:none;border-right:1px solid ${border};border-radius:0;padding:0;flex-basis:0;flex-grow:1;height:3em;display:flex;align-items:center;justify-content:center;cursor:pointer`
  ),
  numbers: css(`display:flex;border:1px solid ${border};overflow:hidden`),
};
export const toggle = {
  button: css(
    `box-shadow:0 2px 8px rgba(0,0,0,0.18);transition-duration:200ms;transition-property:background-color, box-shadow, border-color, opacity, transform;padding:0.73em 1.45em;font-size:1.27em;line-height:initial;display:inline-flex;align-items:center;gap:0.45em;color:#fff;cursor:pointer;font-family:${systemFont};font-weight:500;letter-spacing:0.01em`
  ),
  icon: css("width:1em;height:1em;display:block"),
  iconBox: css("display:inline-flex;flex-shrink:0"),
  label: css("line-height:1"),
  place: css("position:fixed;pointer-events:auto"),
};
