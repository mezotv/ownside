import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { withOpacity } from "./colors.js";
import { addStyles } from "./engagement-tools.js";
import { addShadow } from "./guide-popup-style.js";
import type { Modal } from "./modal.js";
import { placeInWindow } from "./placement.js";
import { outerArea, scopeCss, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const own = ".px-engagement-wrapper-survey";
const scoreTypes = new Set([
  "IN_APP_BOOLEAN_SURVEY",
  "IN_APP_CES_SURVEY",
  "IN_APP_RATING_SURVEY",
  "IN_APP_SURVEY_NPS",
]);
export const hasScore = (type: string) => scoreTypes.has(type);
export const hasPages = ({ contentSubType }: Fields) =>
  contentSubType === "MULTIPLE_QUESTION_PER_PAGE";
export const coversPage = ({ overlayColor, overlayFill }: Fields) =>
  Boolean(overlayColor) && Number(overlayFill) > 0;

/** Put a survey that is not a bar at its place in the window. */
export const placeSurvey = (
  box: HTMLElement,
  content: Fields,
  settings: Settings,
  isDesktop = false
) => {
  if (content.viewType !== "DIALOG") {
    return;
  }
  if (isDesktop || settings.is("disableEngagementReposition")) {
    box.style.position = "fixed";
    box.style.top = "0px";
    box.style.left = "0px";
    return;
  }
  placeInWindow(
    box,
    textOf(content.horizontalPosition) || "center",
    textOf(content.verticalPosition) || "center",
    {
      left: Number(content.positionLeftDelta) || 0,
      top: Number(content.positionTopDelta) || 0,
    }
  );
};

const addOwnStyles = (
  box: HTMLElement,
  content: Fields,
  settings: Settings
) => {
  addStyles(box, content, settings, {
    own,
    shared: ".px-engagement-wrapper",
  });
  const parts = [
    ...listOf(content.steps).map((item) => ["step", fieldsOf(item)] as const),
    ...listOf(content.surveyPages).map(
      (item) => ["page", fieldsOf(item)] as const
    ),
  ];
  for (const [name, { id, style }] of parts) {
    const css = textOf(style);
    if (css) {
      const area = `${own} #${name}-${String(id)}`;
      box.append(styleElement(scopeCss(css, area, outerArea), settings));
    }
  }
};
const addBar = (box: HTMLElement, content: Fields) => {
  const { style } = box;
  box.classList.add("apt-survey-bar");
  style.width = "100%";
  style.left = "0px";
  style[content.barPosition === "TOP" ? "top" : "bottom"] =
    `${String(content.barOffset || 0)}px`;
};
/** Let a bar show the score and the comment next to each other. */
const combine = (box: HTMLElement, { autoHeight, surveyVersion }: Fields) => {
  if (surveyVersion === 0) {
    box.classList.add("apt-container-bar-and-combine-old");
    return;
  }
  box.classList.add("apt-container-bar-and-combine");
  box.classList.toggle("apt-none-auto-height", !autoHeight);
};

/** Dress the box of a survey as the account designed it. */
export const dressSurvey = (
  { closeButton, content: box, overlay, root }: Modal,
  content: Fields,
  settings: Settings,
  isDesktop: boolean,
  drawFirst: () => HTMLElement
) => {
  closeButton.setAttribute("aria-label", "exit survey");
  root.dataset.aptIgnoreVisible = "true";
  root.classList.add("apt-popup-disable-overlay");
  box.dataset.aptDisableSelector = "true";
  box.classList.add(
    "apt-survey-popup",
    "apt-popup-content-disable-overlay",
    "apt-engagement-wrapper-survey",
    "apt-engagement-wrapper",
    "px-engagement-wrapper-survey",
    "px-engagement-wrapper"
  );
  const layer = content.zindex || content.zIndex;
  if (layer) {
    for (const element of [root, box, overlay]) {
      element.style.zIndex = String(layer);
    }
  }
  addOwnStyles(box, content, settings);
  box.append(drawFirst());
  if (!content.autoHeight) {
    box.style.height = `${String(content.height)}px`;
  } else if (hasPages(content)) {
    box.style.maxHeight = "100%";
  }
  const isDialog = content.viewType === "DIALOG";
  if (isDialog) {
    box.style.width = `${String(content.width)}px`;
    placeSurvey(box, content, settings, isDesktop);
  } else {
    addBar(box, content);
  }
  if (
    hasScore(String(content.contentType)) &&
    content.mergeFirstSteps &&
    content.viewType === "BAR"
  ) {
    combine(box, content);
  }
  const fill = content.backgroundFill ? Number(content.backgroundFill) : 100;
  box.style.background = withOpacity(content.backgroundColor, fill / 100);
  if (isDialog) {
    box.style.borderRadius = `${String(content.borderRadius)}px`;
  }
  if (Number(content.overlayFill) > 0) {
    overlay.style.background = withOpacity(
      content.overlayColor,
      Number(content.overlayFill) / 100
    );
    overlay.style.display = "block";
  }
  if (content.showShadow) {
    addShadow(box, content.shadowSettings);
  }
};

/** All HTML of one step, in the order that checks read it. */
export const surveyMarkup = (step: Fields) => {
  const text = (...names: string[]) =>
    names.map((name) => textOf(step[name]) ?? "").join("");
  switch (step.type) {
    case "CONTENT": {
      return text("html");
    }
    case "MULTIPLE_CHOICE_QUESTION": {
      const answers = listOf(step.answers).map(
        (item) => textOf(fieldsOf(item).text) ?? ""
      );
      return answers.join("") + text("question");
    }
    case "OPEN_TEXT": {
      return text("question");
    }
    default: {
      return text(
        "titleHtml",
        "notSatisfiedHtml",
        "satisfiedHtml",
        "defaultComment"
      );
    }
  }
};
export const isSurvey = (type: string) =>
  hasScore(type) || type === "IN_APP_MULTIPLE_QUESTION_SURVEY";
