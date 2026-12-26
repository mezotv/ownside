import { drawing } from "./nodes.js";

/** Elements only exist in browsers, so their classes are made when a launchpad needs them. */
export const defineElement = (
  name: string,
  create: () => CustomElementConstructor
) => {
  if (!customElements.get(name)) {
    customElements.define(name, create());
  }
};
export const openRoot = (host: HTMLElement, rules: string) => {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(rules);
  root.adoptedStyleSheets = [sheet];
  return root;
};
/** An event that also leaves the shadow root of the element. */
export const announce = <Detail>(
  host: HTMLElement,
  name: string,
  detail?: Detail
) =>
  host.dispatchEvent(
    new CustomEvent(name, { bubbles: true, composed: true, detail })
  );

/** A text of the element, in the language that the launchpad carries in its `strings` element. */
export const textFor = (
  host: HTMLElement,
  key: string,
  fallback: string,
  values: Record<string, number> = {}
) => {
  const holder = host.getAttribute("strings");
  const root = host.getRootNode();
  const translated =
    holder && root instanceof DocumentFragment && "getElementById" in root
      ? root
          .querySelector(
            `#${CSS.escape(holder)} [data-string="${CSS.escape(key)}"]`
          )
          ?.textContent?.trim()
      : undefined;
  return (translated || fallback).replaceAll(
    /\{(?<name>\w+)\}/gu,
    (whole, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : whole
  );
};

const line = {
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
};
const picture = (
  width: number,
  viewBox: string,
  strokeWidth: string,
  ...lines: Node[]
) =>
  drawing(
    "svg",
    {
      "aria-hidden": "true",
      focusable: "false",
      height: String(width),
      viewBox,
      width: String(width),
      ...line,
      "stroke-width": strokeWidth,
    },
    ...lines
  );
export const backIcon = () =>
  picture(16, "0 0 16 16", "2", drawing("path", { d: "M11 2 5 8l6 6" }));
export const searchIcon = () =>
  picture(
    24,
    "0 0 24 24",
    "3",
    drawing("circle", { cx: "9", cy: "9", r: "7" }),
    drawing("path", { d: "m14.5 14.5 8 8" })
  );
export const moreIcon = () =>
  picture(24, "0 0 24 24", "2", drawing("path", { d: "m9 11 3 3 3-3" }));
export const newTabIcon = () =>
  picture(
    12,
    "0 0 24 24",
    "2.5",
    drawing("path", { d: "M11 3H3v18h18v-8M15 2h7v7M22 2 9 15" })
  );
export const spinner = () =>
  picture(
    40,
    "0 0 40 40",
    "3",
    drawing("circle", {
      cx: "20",
      cy: "20",
      r: "13",
      stroke: "#0072d6",
      "stroke-opacity": "0.2",
    }),
    drawing(
      "path",
      { d: "M20 7a13 13 0 0 1 6 1.5", stroke: "#0072d6" },
      drawing("animateTransform", {
        attributeName: "transform",
        dur: "0.6s",
        from: "0 20 20",
        repeatCount: "indefinite",
        to: "360 20 20",
        type: "rotate",
      })
    )
  );
