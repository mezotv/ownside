import { calendarStyles } from "./embed-look-calendar.js";
import { fieldStyles } from "./embed-look-fields.js";
import {
  boxOf,
  columnGap,
  fontOf,
  mask,
  onlyIf,
  rowGap,
  rule,
  theme,
  wrapping,
} from "./embed-look-kit.js";

const ink = "#212d3a";
const edge = "#959494";
const alarm = "#e51520";
const quiet = "rgba(81,99,131,.87)";
const input = {
  "background-color": "#f5f8fa",
  "border-color": edge,
  "border-radius": "3px",
  "border-style": "solid",
  "border-width": "1px 1px 1px 1px",
  color: ink,
  "font-family": "Helvetica",
  "font-size": "1em",
  padding: "10px",
  "placeholder-color": "#253342",
};
/** HubSpot misspells the borders of these controls, so browsers use their own width. */
const mark = { ...input, "border-width": "medium", padding: "8px" };
const defaults = {
  background: {
    "border-color": "#fff",
    "border-radius": "0px",
    "border-style": "none",
    "border-width": "1px 1px 1px 1px",
    padding: "40px",
  },
  button: {
    "background-color": "#ff5c35",
    "background-image": "none",
    "border-color": "initial",
    "border-radius": "3px",
    "border-style": "none",
    "border-width": "0px 0px 0px 0px",
    "box-shadow": "none",
    color: "#fff",
    "font-family": "Helvetica",
    "font-size": "1em",
    "font-weight": "700",
    padding: "12px 24px",
  },
  datepicker: { "background-color": "#fff", "border-radius": "16px" },
  erroralert: { color: alarm, "font-family": "Helvetica", "font-size": "1em" },
  "field-checkbox": mark,
  "field-description": {
    color: quiet,
    "font-family": "Helvetica",
    "font-size": "0.8em",
  },
  "field-footer": {
    color: quiet,
    "font-family": "Helvetica",
    "font-size": "0.8em",
  },
  "field-input": input,
  "field-label": { color: ink, "font-family": "Helvetica", "font-size": "1em" },
  "field-radio": mark,
  "field-textarea": { ...input, "border-width": "medium" },
  heading: { color: ink, "font-family": "Helvetica", "text-shadow": "none" },
  infoalert: {
    color: "#253342",
    "font-family": "Helvetica",
    "font-size": "1em",
  },
  module: { "vertical-spacing": "10px" },
  "navigationrow-buttons": { "justify-content": "space-between" },
  "navigationrow-buttons-single": { "justify-content": "end" },
  "progressbar-progressLine": {
    "background-color": "#018184",
    "background-image": "none",
    "border-color": edge,
    "border-style": "none",
  },
  "progressbar-text": {
    color: ink,
    "font-family": "Helvetica",
    "font-size": "1em",
  },
  "progressbar-trackLine": { "background-color": "#d9d9d9" },
  richtext: { color: ink, "font-family": "Helvetica", "font-size": "1em" },
  row: { "horizontal-spacing": "30px", "vertical-spacing": "20px" },
};
const variables = Object.fromEntries(
  Object.entries(defaults).flatMap(([part, rules]) =>
    Object.entries(rules).map(([name, value]) => [
      `--hsf-default-${part}__${name}`,
      value,
    ])
  )
);
const textOf = (part: string, color = "color") => ({
  ...fontOf(part),
  ...wrapping,
  color: theme(part, "color", `global__${color}`),
});
const buttonIn = (state: string, background: string) =>
  rule(`.hsfc-Button:not([disabled]):${state}`, {
    backgroundColor: theme(
      `button--${state}`,
      "background-color",
      "button__background-color",
      background
    ),
    borderColor: theme(
      `button--${state}`,
      "border-color",
      "button__border-color",
      "default-button__border-color"
    ),
    color: theme(
      `button--${state}`,
      "color",
      "button__color",
      "default-button__color"
    ),
  });
const corner = (name: string) => [name, theme("background-banner", name)];
const step = (name: string) => `.hsfc-Step--layoutTemplate-${name}`;
/** The picture of a step touches one side of its questions. */
const stacked = (name: string, direction: string, side: string) => [
  rule(step(name), { flexDirection: direction }),
  rule(
    `${step(name)}>.hsfc-Step__Banner`,
    Object.fromEntries([
      ["height", "200px"],
      ...["left", "right"].map((end) => corner(`border-${side}-${end}-radius`)),
    ])
  ),
];
const beside = (name: string, side: "left" | "right", share: number) => [
  rule(step(name), { flexDirection: side === "right" ? "row" : "row-reverse" }),
  rule(
    `${step(name)}>.hsfc-Step__Banner`,
    Object.fromEntries([
      ["width", `${share}%`],
      ...["bottom", "top"].map((end) =>
        corner(`border-${end}-${side === "right" ? "left" : "right"}-radius`)
      ),
    ])
  ),
  onlyIf(
    "screen and (min-width:768px)",
    rule(`${step(name)}>.hsfc-Step__Content`, { width: `${100 - share}%` })
  ),
  onlyIf(
    "screen and (max-width:767px)",
    rule(step(name), { display: "block" }),
    rule(`${step(name)}>.hsfc-Step__Banner`, { display: "none" })
  ),
];
const badge = ".hsfc-ReCaptchaV3__Badge";
const hiddenText = {
  borderWidth: "0",
  clip: "rect(0,0,0,0)",
  height: "1px",
  margin: "-1px",
  overflow: "hidden",
  padding: "0",
  position: "absolute",
  whiteSpace: "nowrap",
  width: "1px",
};

/** The look of a form whose account and page change nothing. */
export const embedStyles = [
  rule(":root", variables),
  "html,body{overflow-x:hidden}body{margin:0;height:fit-content}#form-target{height:fit-content}",
  rule(".hsfc-Form,.hsfc-PostSubmit", {
    background: "none",
    border: "none",
    fontFamily: "var(--hsf-global__font-family,Helvetica)",
    margin: "0",
    padding: "0",
  }),
  rule(".hsfc-Step", {
    ...boxOf("background"),
    backgroundImage: theme("background", "background-image"),
    backgroundPosition: theme("background", "background-position"),
    backgroundRepeat: theme("background", "background-repeat"),
    backgroundSize: theme("background", "background-size"),
    boxSizing: "border-box",
    display: "flex",
    height: "auto",
    width: "100%",
  }),
  rule(".hsfc-Step__Content", {
    boxSizing: "border-box",
    padding: theme("background", "padding"),
    width: "100%",
  }),
  ".hsfc-Step .hsfc-Step__Banner{background-color:#ebf0f5}",
  ...stacked("top", "column-reverse", "bottom"),
  ...stacked("bottom", "column", "top"),
  ...beside("right", "right", 50),
  ...beside("twoThirdRight", "right", 30),
  ...beside("left", "left", 50),
  ...beside("twoThirdLeft", "left", 30),
  rule(".hsfc-Step__Content .hsfc-ResetLink", {
    color: theme("field-label", "color", "global__color"),
    display: "block",
    fontFamily: fontOf("field-label").fontFamily,
    margin: "0 0 30px auto",
  }),
  rule(".hsfc-Row", {
    boxSizing: "border-box",
    display: "grid",
    gap: columnGap,
    gridTemplateColumns: "repeat(auto-fit,minmax(0,1fr))",
    marginBottom: rowGap,
    width: "100%",
  }),
  ".hsfc-Step .hsfc-Step__Content>:last-child{margin-bottom:0}",
  rule(".hsfc-NavigationRow", { marginTop: `calc(${rowGap} * 2)` }),
  rule(".hsfc-NavigationRow__Alerts", { marginBottom: rowGap }),
  rule(".hsfc-NavigationRow__Buttons", {
    alignItems: "center",
    display: "flex",
    flexDirection: "row",
    flexGrow: "1",
    gap: columnGap,
    justifyContent: theme("navigationrow-buttons", "justify-content"),
  }),
  rule(".hsfc-NavigationRow__Buttons:has(>:only-child)", {
    justifyContent: theme("navigationrow-buttons-single", "justify-content"),
  }),
  onlyIf(
    "(max-width:430px)",
    rule(".hsfc-Row,.hsfc-NavigationRow__Buttons", {
      display: "flex",
      flexDirection: "column",
      gap: rowGap,
    }),
    ".hsfc-NavigationRow__Buttons>*{width:100%}"
  ),
  rule(".hsfc-Button", {
    ...boxOf("button"),
    backgroundImage: theme("button", "background-image"),
    boxShadow: theme("button", "box-shadow"),
    color: theme("button", "color"),
    cursor: "pointer",
    display: "block",
    ...fontOf("button"),
    fontWeight: theme("button", "font-weight"),
    margin: "0",
    overflowWrap: "break-word",
    padding: theme("button", "padding"),
    position: "relative",
    textAlign: "center",
    transition:
      "transform .2s ease-out,background-color .2s linear,box-shadow .2s",
    width: "var(--hsf-button__width,auto)",
    wordBreak: "break-word",
  }),
  ".hsfc-Button[disabled]{cursor:not-allowed;filter:brightness(90%)}",
  buttonIn("hover", "default-button--hover__background-color"),
  buttonIn("focus", "default-button__background-color"),
  ".hsfc-Button--loading{color:transparent!important}",
  rule(".hsfc-Button--loading::after", {
    ...mask(
      '<circle cx="8" cy="8" r="6.5" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/><path d="M8 1.5A6.5 6.5 0 0 1 14.5 8" fill="none" stroke="#000" stroke-linecap="round" stroke-opacity=".6" stroke-width="2"/>',
      "1em"
    ),
    animation: "hsfc-turn .75s infinite linear",
    backgroundColor: theme("button", "color"),
    content: '""',
    height: "1em",
    left: "calc(50% - .5em)",
    position: "absolute",
    top: "calc(50% - .5em)",
    width: "1em",
  }),
  "@keyframes hsfc-turn{to{transform:rotate(1turn)}}",
  ".hsfc-Button:not([disabled]):hover{transform:translateY(-1px)}",
  ".hsfc-Button:not([disabled]):active{transform:translateY(1px);box-shadow:none}",
  rule(".hsfc-ErrorAlert", textOf("erroralert", "error-color")),
  rule(".hsfc-InfoAlert", {
    ...fontOf("infoalert"),
    ...wrapping,
    color: theme("infoalert", "color"),
  }),
  rule(
    ".hsfc-RichText,.hsfc-ReCaptchaV2__Statement,.hsfc-ReCaptchaV3__Statement",
    textOf("richtext")
  ),
  '.hsfc-RichText:after{content:"";display:block;clear:both}',
  ".hsfc-RichText p{color:inherit;font:inherit;text-decoration:inherit}",
  rule(".hsfc-Heading", {
    ...wrapping,
    color: theme("heading", "color", "global__color"),
    fontFamily: fontOf("heading").fontFamily,
    textShadow: theme("heading", "text-shadow"),
  }),
  rule(".hsfc-ScreenReaderOnly", hiddenText),
  rule(".hsfc-LiveRegionContent", { ...hiddenText, margin: "0" }),
  ".hsfc-LinkImage{display:grid}",
  ".hsfc-LinkImage img{height:auto;max-width:100%;overflow:auto;width:auto}",
  rule(".hsfc-LinkButton", {
    background: "none",
    border: "none",
    color: "#253342",
    fontSize: "var(--hsf-global__font-size,1em)",
    fontWeight: "500",
    paddingLeft: "0",
    textAlign: "left",
  }),
  ".hsfc-LinkButton:hover{cursor:pointer;text-decoration:underline}",
  rule(".hsfc-ProgressBar__Text", {
    ...fontOf("progressbar-text"),
    color: theme("progressbar-text", "color", "global__color"),
    marginBottom: "4px",
    marginLeft: "4px",
  }),
  rule(".hsfc-ProgressBar__Progress", {
    backgroundColor: theme("progressbar-trackLine", "background-color"),
    borderRadius: "12px",
    height: "12px",
    minWidth: "100%",
  }),
  rule(".hsfc-ProgressBar__Progress>div", {
    backgroundColor: theme("progressbar-progressLine", "background-color"),
    backgroundImage: theme("progressbar-progressLine", "background-image"),
    borderColor: theme("progressbar-progressLine", "border-color"),
    borderRadius: "12px",
    borderStyle: theme("progressbar-progressLine", "border-style"),
    borderWidth: "var(--hsf-progressbar-progressLine__border-width)",
    boxSizing: "border-box",
    height: "12px",
    transition: "width .3s ease-in-out",
  }),
  ".hsfc-ReCaptchaV2{min-height:60px}.hsfc-ReCaptchaV2--hideBadge{min-height:0}",
  ".hsfc-ReCaptchaV2--customBadge .grecaptcha-badge,.hsfc-ReCaptchaV2--hideBadge .grecaptcha-badge{display:none}",
  ".hsfc-ReCaptchaV2 .grecaptcha-badge{margin:0}",
  rule(badge, {
    background: "#f9f9f9",
    borderRadius: "3px",
    boxShadow: "0 0 5px gray",
    display: "flex",
    maxWidth: "100%",
    minHeight: "60px",
    width: "256px",
  }),
  rule(`${badge}--text`, {
    background: "#1a73e8",
    color: "#fff",
    display: "flex",
    flex: "1 1 166px",
    flexDirection: "column",
    fontFamily: "Roboto,helvetica,arial,sans-serif",
    fontSize: "13px",
    fontWeight: "400",
    justifyContent: "center",
    lineHeight: "20px",
    minWidth: "0",
    overflowWrap: "anywhere",
    padding: "0 16px",
  }),
  `${badge}--text strong{font-weight:500}`,
  rule(`${badge}--logo`, {
    alignSelf: "center",
    flexShrink: "0",
    height: "60px",
    width: "70px",
  }),
  rule(`${badge}--logo>div`, {
    background:
      "url(https://www.gstatic.com/recaptcha/api2/logo_48.png) no-repeat",
    height: "48px",
    margin: "8px 13px 0",
    width: "48px",
  }),
  ...fieldStyles,
  ...calendarStyles,
].join("\n");
