import { animationRules } from "./animations.js";
import { fontRules } from "./fonts.js";

const top = 2_147_483_647;
const wrapper = ".ins-preview-wrapper";

/** The nine places of a window. The styles keep Insider's class names. */
const placeRules = () => {
  const rows = [
    ["top", "top:0", "0"],
    ["middle", "top:50%", "-50%"],
    ["bottom", "bottom:0", "0"],
  ];
  const columns = [
    ["left", "left:0", "0"],
    ["center", "left:50%", "-50%"],
    ["right", "right:0", "0"],
  ];
  return rows
    .flatMap(([row, vertical, y]) =>
      columns.map(
        ([column, horizontal, x]) =>
          `.ins-pos-${row}-${column}{position:fixed;${vertical};${horizontal};transform:translate(${x},${y});z-index:${top}}`
      )
    )
    .join("");
};

const page = (selector: string) => `html.ins-mobile-app body:has(${selector})`;
const important = (rules: string[]) =>
  rules.map((rule) => `${rule}!important`).join(";");
/**
 * Safari in an app moves fixed elements when the keyboard opens. There, the page itself
 * becomes the box that aligns the campaign.
 */
const appRules = () => {
  const places = [
    ["top-center", "flex-start", "center", ""],
    ["bottom-center", "flex-end", "center", ""],
    ["middle-left", "center", "flex-start", "margin-right"],
    ["middle-center", "center", "center", ""],
    ["middle-right", "center", "flex-end", "margin-left"],
  ] as const;
  const child = (place: string) => `>${wrapper}.ins-pos-${place}`;
  const every = page(places.map(([place]) => child(place)).join(","));
  const sides = ["top", "right", "bottom", "left"];
  return `@supports (-webkit-touch-callout:none) and (contain:layout){${[
    `${every}{${important([
      "position:fixed",
      ...sides.map((side) => `${side}:0`),
      "margin:0",
      "padding:0",
      "border:0",
      "display:flex",
      "flex-direction:column",
    ])}}`,
    ...places.map(
      ([place, justify, align]) =>
        `${page(child(place))}{${important([`justify-content:${justify}`, `align-items:${align}`])}}`
    ),
    `${every}>${wrapper}:is(${places.map(([place]) => `.ins-pos-${place}`).join(",")}){${important(
      [
        "position:relative",
        ...sides.map((side) => `${side}:auto`),
        "transform:none",
        "contain:layout",
        "flex:0 0 auto",
      ]
    )}}`,
    ...places.map(({ 0: place, 3: margin }) =>
      margin
        ? `${page(child(place))}${child(place)}{${important([`${margin}:auto`])}}`
        : ""
    ),
  ].join("")}}`;
};

const generalRules = `
:is(.ins-preview-wrapper,.ins-content-wrapper),
:is(.ins-preview-wrapper,.ins-content-wrapper) * { box-sizing: border-box }
:is(.ins-preview-wrapper,.ins-content-wrapper) .ins-notification-content {
  background-size: 100% 100%; letter-spacing: normal !important }
${wrapper} div { display: block; font-style: inherit; text-align: inherit }
${wrapper} :is(div,img,p,span,a,i) { border-radius: initial !important }
${wrapper} a, ${wrapper} a:active, ${wrapper} a:hover {
  color: initial; outline: 0; text-decoration: none }
${wrapper} :is(form,fieldset) { margin: 0 !important }
#ins-frameless-overlay { background-color: #000; cursor: pointer; height: 100%; left: 0;
  opacity: .6; position: fixed; top: 0; width: 100%; z-index: ${top - 1} }
.insider-prevent-scroll { height: 100%; overflow: hidden !important; position: fixed; width: 100% }
.ins-confetti-canvas { height: 100vh; position: fixed; top: 0; width: 100%; z-index: ${top} }
.ins-slider { background-color: inherit }
`;
const formRules = `
.ins-validation-error { border: 1px solid red !important }
[id*=ins-required-text-] { color: red; font-size: 12px; padding: 5px 0; text-align: center }
.ins-other-text { border: none; border-bottom: solid 1px #d4d6d4; border-radius: 3px !important;
  box-sizing: border-box; color: #555; height: 45px; margin-top: 5px; outline: none !important;
  padding: 0 15px; width: 100% }
.ins-element-content input.ins-dynamic-input { text-align: left }
.ins-input-error-text { text-align: left; width: 100% }
.ins-dynamic-input-reference .ins-selectable-element { position: relative }
.ins-dynamic-input-reference .ins-dynamic-input { font-size: 14px }
.ins-dynamic-country-code { border-left: 0; border-right: 0; color: #000; left: 7px;
  position: absolute; top: 5px }
.ins-dynamic-country-code + input { text-indent: 75px }
.ins-dynamic-country-code select { appearance: none; background-color: #6f6b6b00; border: 0;
  height: 35px; left: 0; opacity: 0; position: absolute; top: 0; width: 100% }
.ins-dynamic-country-code .ins-phone-country-code-content { display: flex; line-height: 21px;
  margin-top: 6px }
.ins-dynamic-country-code .ins-phone-country-code-content span { color: #000; font-size: 14px;
  font-weight: 700; padding-right: 13px; position: relative }
.ins-dynamic-country-code .ins-phone-country-code-content span:after { border-bottom: solid 1px #aaa;
  border-left: solid 1px #aaa; content: ""; height: 7px; position: absolute; right: 0; top: 5px;
  transform: rotate(-45deg); width: 7px }
.ins-dynamic-country-code .ins-phone-country-code-content i { color: #484646; font-size: 12px;
  font-style: normal; margin-left: 5px }
`;
const helperRules = `
.ins-trigger-absolute { position: absolute }
:is(.ins-trigger-fixed,.ins-trigger-fixed-active) { position: fixed }
.ins-trigger-position-left { left: 0 }
.ins-trigger-position-right { right: 0 }
.ins-trigger-position-top { top: 0 }
.ins-trigger-position-bottom { bottom: 0 }
.ins-display-block { display: block !important }
.ins-display-none { display: none !important }
.ins-position-fixed { position: fixed }
.ins-cursor-default { cursor: default !important }
${wrapper} .ins-cursor-initial { cursor: initial !important }
${wrapper} .ins-cursor-default-2 * { cursor: default !important }
${wrapper} .ins-cursor-move * { cursor: move !important }
${wrapper} a.ins-element-link { border-bottom: unset }
.ins-block-events,
${wrapper} div[data-element-name=text] a.ins-element-link[href="javascript:void(0)"] {
  pointer-events: none }
`;

/** The rules that every template uses. */
export const templateStyles = () =>
  [
    fontRules(),
    generalRules,
    placeRules(),
    appRules(),
    formRules,
    helperRules,
    animationRules(),
  ].join("");
