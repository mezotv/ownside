import { parseColor } from "@ownside/widget/theme";

import type { Survey } from "./survey-model.js";
import { leadingNumber, textOf } from "./values.js";
import type { Properties } from "./values.js";

const dark = "#020617";
const topLayer = "2147483645";
const systemFonts =
  'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** Let the browser turn a color name into a hex or rgb value. */
const resolveColor = (color: string) => {
  const canvas = document.createElement("canvas").getContext("2d");
  if (canvas) {
    canvas.fillStyle = color;
  }
  return parseColor(String(canvas?.fillStyle ?? color));
};
/** Choose text that people can read on this color. */
const textOn = (color: string) => {
  const [red = 255, green = 255, blue = 255] = resolveColor(color) ?? [];
  const brightness = Math.hypot(
    red * Math.sqrt(0.299),
    green * Math.sqrt(0.587),
    blue * Math.sqrt(0.114)
  );
  return brightness > 127.5 ? dark : "white";
};

const isDocked = ({ appearance, type }: Survey) =>
  ["center", "left", "right"].includes(
    textOf(appearance.position) || "right"
  ) && !(type === "widget" && appearance.widgetType === "tab");

/** Turn the account's appearance settings into the custom properties that PostHog names. */
export const surveyVariables = (survey: Survey) => {
  const { appearance } = survey;
  const read = (name: string, fallback: string) =>
    textOf(appearance[name]) ?? fallback;
  const background = read("backgroundColor", "#eeeded");
  const button = read("submitButtonColor", "black");
  const active = read("ratingButtonActiveColor", "black");
  const widget = read("widgetColor", "black");
  const radius = read("borderRadius", "10px");
  const font = read("fontFamily", "inherit");
  const ownInput =
    textOf(appearance.inputBackground) ||
    textOf(appearance.inputBackgroundColor);
  const input = ownInput || (background === "white" ? "#f8f8f8" : "white");
  const inputText = textOf(appearance.inputTextColor) || textOn(input);
  const docked = isDocked(survey);
  return {
    "--ph-survey-background-color": background,
    "--ph-survey-border-bottom": docked
      ? "none"
      : "1.5px solid var(--ph-survey-border-color)",
    "--ph-survey-border-color": read("borderColor", "#c9c6c6"),
    "--ph-survey-border-radius": docked ? `${radius} ${radius} 0 0` : radius,
    "--ph-survey-box-padding": read("boxPadding", "20px 24px"),
    "--ph-survey-box-shadow": read(
      "boxShadow",
      "0 4px 12px rgba(0, 0, 0, 0.15)"
    ),
    "--ph-survey-disabled-button-opacity": read("disabledButtonOpacity", "0.6"),
    "--ph-survey-font-family":
      font === "inherit"
        ? font
        : [font, systemFonts].filter(Boolean).join(", "),
    "--ph-survey-input-background": input,
    "--ph-survey-input-text-color": inputText,
    "--ph-survey-max-width": read("maxWidth", "300px"),
    "--ph-survey-outline-color": read(
      "outlineColor",
      "rgba(59, 130, 246, 0.8)"
    ),
    "--ph-survey-rating-active-bg-color": active,
    "--ph-survey-rating-active-text-color": textOn(active),
    "--ph-survey-rating-bg-color": read("ratingButtonColor", "white"),
    "--ph-survey-rating-text-color": inputText,
    "--ph-survey-scrollbar-thumb-color": read(
      "scrollbarThumbColor",
      "var(--ph-survey-border-color)"
    ),
    "--ph-survey-scrollbar-track-color": read(
      "scrollbarTrackColor",
      "var(--ph-survey-background-color)"
    ),
    "--ph-survey-submit-button-color": button,
    "--ph-survey-submit-button-text-color":
      textOf(appearance.submitButtonTextColor) || textOn(button),
    "--ph-survey-text-primary-color":
      textOf(appearance.textColor) || textOn(background),
    "--ph-survey-text-subtle-color": read("textSubtleColor", "#939393"),
    "--ph-survey-z-index": read("zIndex", topLayer),
    "--ph-widget-color": widget,
    "--ph-widget-text-color": textOn(widget),
    "--ph-widget-z-index": read("zIndex", topLayer),
  };
};

export type Placement = Record<string, string>;
const placements = new Map<string, Placement>(
  Object.entries({
    center: { left: "50%", transform: "translateX(-50%)" },
    left: { left: "30px" },
    middle_center: {
      left: "50%",
      top: "50%",
      transform: "translate(-50%, -50%)",
    },
    middle_left: { left: "0", top: "50%", transform: "translate(30px, -50%)" },
    middle_right: {
      right: "0",
      top: "50%",
      transform: "translate(-30px, -50%)",
    },
    top_center: { left: "50%", top: "0", transform: "translate(-50%, 30px)" },
    top_left: { left: "0", top: "0", transform: "translate(30px, 30px)" },
    top_right: { right: "0", top: "0", transform: "translate(-30px, 30px)" },
  })
);
export const popupPlacement = ({ appearance, type }: Survey): Placement => {
  if (type === "external_survey") {
    return {};
  }
  const beside = type === "widget" && appearance.widgetType === "tab";
  return (
    placements.get(textOf(appearance.position) ?? "right") ?? {
      right: beside ? "60px" : "30px",
    }
  );
};
const tabPlacements = new Map<string, Placement>(
  Object.entries({
    bottom: { bottom: "0", left: "50%", transform: "translateX(-50%)" },
    left: {
      left: "0",
      top: "50%",
      transform: "rotate(90deg) translateY(-100%)",
      transformOrigin: "left top",
    },
    right: {
      right: "0",
      top: "50%",
      transform: "rotate(-90deg) translateY(-100%)",
      transformOrigin: "right top",
    },
    top: { left: "50%", top: "0", transform: "translateX(-50%)" },
  })
);
export const tabPlacement = ({ appearance }: Survey): Placement =>
  tabPlacements.get(textOf(appearance.tabPosition) ?? "right") ??
  tabPlacements.get("right") ??
  {};

const margin = 20;
const gap = 12;
const roomBelow = 250;
/** Place a survey below the element that opens it, or above when there is no room. */
export const besideElement = (trigger: Element, appearance: Properties) => {
  const { bottom, left, top, width } = trigger.getBoundingClientRect();
  const size = leadingNumber(textOf(appearance.maxWidth) || "300px") || 300;
  const centered = left + width / 2 - size / 2;
  const start = Math.max(
    Math.min(centered, window.innerWidth - size - margin),
    margin
  );
  const below = window.innerHeight - bottom;
  const above = below < roomBelow && top > below;
  return {
    bottom: above ? `${window.innerHeight - top + gap}px` : "auto",
    left: `${start}px`,
    position: "fixed",
    right: "auto",
    top: above ? "auto" : `${bottom + gap}px`,
    zIndex: topLayer,
  };
};

export const place = (node: HTMLElement, ...placement: Placement[]) => {
  Object.assign(node.style, ...placement);
};

const css = `
.ph-survey,.ph-survey-widget-tab{z-index:var(--ph-survey-z-index);position:fixed;font-family:var(--ph-survey-font-family)}
.ph-survey{bottom:0;box-sizing:border-box;width:var(--ph-survey-max-width);min-width:300px;max-width:85%;color:var(--ph-survey-text-primary-color);font-size:14px;line-height:1.4}
.ph-survey *{box-sizing:border-box;color:inherit;font-family:inherit}
.ph-survey h3,.ph-survey p,.ph-survey input{margin:0}
.survey-form,.thank-you-message,.intro-screen{position:relative;margin:0;padding:var(--ph-survey-box-padding);border:1.5px solid var(--ph-survey-border-color);border-bottom:var(--ph-survey-border-bottom);border-radius:var(--ph-survey-border-radius);background:var(--ph-survey-background-color);box-shadow:var(--ph-survey-box-shadow);animation:survey-enter .25s ease-out}
.survey-box,.question-container,.bottom-section,.thank-you-message,.intro-screen{display:flex;flex-direction:column;gap:8px}
.survey-box{gap:16px}
.thank-you-message,.intro-screen{text-align:center}
.thank-you-message .bottom-section,.intro-screen .bottom-section{margin-top:12px}
.survey-question{display:block;font-size:14px;font-weight:500}
.thank-you-message-header,.intro-screen-header{font-size:17px}
.survey-question-description,.thank-you-message-body,.intro-screen-body{margin-top:4px;font-size:13px;opacity:.8;overflow-wrap:anywhere}
.survey-question-description img,.thank-you-message-body img,.intro-screen-body img{max-width:100%;height:auto}
.ph-survey textarea,.ph-survey input[type=text],.multiple-choice-options label{padding:10px;border:1.5px solid var(--ph-survey-border-color);border-radius:4px;background:var(--ph-survey-input-background);color:var(--ph-survey-input-text-color);font-size:13px}
.ph-survey textarea,.ph-survey input[type=text]{width:100%}
.ph-survey :is(button,input,textarea,a):focus-visible{outline:2px solid var(--ph-survey-outline-color);outline-offset:2px}
.ph-survey button,.ph-survey-widget-tab{cursor:pointer}
.multiple-choice-options{display:flex;flex-direction:column;gap:8px;max-height:256px;margin:0;padding:2px;border:0;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--ph-survey-scrollbar-thumb-color) var(--ph-survey-scrollbar-track-color)}
.multiple-choice-options label{display:flex;flex-wrap:wrap;align-items:center;gap:8px;cursor:pointer}
.multiple-choice-options label:has(:checked){border-color:var(--ph-survey-rating-active-bg-color);font-weight:700}
.response-choice{display:flex;align-items:center;gap:8px}
.response-choice input{flex:none;width:16px;height:16px;accent-color:var(--ph-survey-rating-active-bg-color)}
.rating-options-emoji{display:flex;justify-content:space-between}
.rating-options-emoji-2{justify-content:space-evenly}
.ratings-emoji{padding:0;border:0;background:none;opacity:.5}
.ratings-emoji:hover,.ratings-emoji.rating-active{opacity:1}
.ratings-emoji svg{display:block;width:44px;height:44px}
.rating-options-number{display:grid;border:1.5px solid var(--ph-survey-border-color);border-radius:6px;overflow:hidden}
.ratings-number{padding:8px 0;border:0;border-inline-end:1px solid var(--ph-survey-border-color);background:var(--ph-survey-rating-bg-color);color:var(--ph-survey-rating-text-color);font-weight:700}
.ratings-number:last-child{border:0}
.ratings-number:hover{text-decoration:underline}
.ratings-number.rating-active{background:var(--ph-survey-rating-active-bg-color);color:var(--ph-survey-rating-active-text-color)}
.rating-text{display:flex;justify-content:space-between;font-size:11px;opacity:.7}
.form-buttons{display:flex;gap:8px}
.form-submit,.form-back{padding:12px;border:0;border-radius:6px;font-weight:700}
.form-submit{flex:1;background:var(--ph-survey-submit-button-color);color:var(--ph-survey-submit-button-text-color)}
.form-submit:disabled{cursor:not-allowed;opacity:var(--ph-survey-disabled-button-opacity)}
.form-back{border:1.5px solid var(--ph-survey-border-color);background:none}
.form-skip{align-self:center;padding:4px 8px;border:0;background:none;text-decoration:underline;opacity:.75}
.validation-hint{font-size:12px;opacity:.7}
.form-cancel{position:absolute;top:0;right:0;display:grid;place-items:center;width:32px;height:32px;padding:0;border:1.5px solid var(--ph-survey-border-color);border-radius:50%;background:#fff;color:#000;transform:translate(50%,-50%)}
.form-cancel svg{width:16px;height:16px}
.footer-branding{align-self:center;font-size:11px;text-decoration:none;opacity:.65}
.ph-survey-widget-tab{padding:10px 12px;border:0;border-radius:3px 3px 0 0;background:var(--ph-widget-color);color:var(--ph-widget-text-color)}
.ph-survey-widget-tab.widget-tab-top{border-radius:0 0 3px 3px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@keyframes survey-enter{from{opacity:0}}
@media (max-width:768px){.ph-survey textarea,.ph-survey input[type=text]{font-size:16px}}
@media (prefers-reduced-motion:reduce){.ph-survey *{animation:none!important;transition:none!important}}
`;
let sheet: CSSStyleSheet | undefined;
/** A constructed sheet needs no nonce under a strict content policy. */
export const surveySheet = () => {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
  }
  return sheet;
};

const hostName = ({ id }: Survey) => `PostHogSurvey-${id}`;
export const findSurveyHost = (survey: Survey) =>
  [...document.querySelectorAll(`.${CSS.escape(hostName(survey))}`)].find(
    ({ shadowRoot }) => shadowRoot
  );
/** Find or create the isolated element that shows a survey. */
export const openSurveyHost = (survey: Survey) => {
  const found = findSurveyHost(survey)?.shadowRoot;
  if (found) {
    return { isNew: false, root: found };
  }
  const host = document.createElement("div");
  host.className = hostName(survey);
  for (const [name, value] of Object.entries(surveyVariables(survey))) {
    host.style.setProperty(name, value);
  }
  const root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [surveySheet()];
  document.body.append(host);
  return { isNew: true, root };
};
