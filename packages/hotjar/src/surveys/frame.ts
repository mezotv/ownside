import { element, icon } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import { readableOn } from "@ownside/widget/theme";

import { directionOf, languageTag } from "./labels.js";
import type { SurveyLabels } from "./labels.js";
import { decorate } from "./look.js";
import type { Poll } from "./model.js";
import { surveyStyles } from "./styles.js";

/** Mount the shadow root of a survey with the colors and the language of the site. */
export const createSurveyHost = (
  { accent, background, id, language, skin }: Poll,
  parent: Element
) =>
  createHost({
    dir: directionOf(language),
    id: `survey_${id}`,
    lang: languageTag(language),
    parent,
    styles: surveyStyles,
    theme: { accent, background, mode: skin, text: readableOn(background) },
  });

/** The launcher or title bar that opens and closes a survey. */
export const createToggle = (
  { buttonLabel, css, display, persist }: Poll,
  labels: SurveyLabels
) => {
  const closesForGood = persist === "once" || display === "mobile_popover";
  const node = element("button", { type: "button" });
  const title = element("span");
  if (display === "button") {
    node.className = "launch";
    node.append(buttonLabel || labels.feedback);
  } else if (display === "bubble") {
    node.className = "launch";
    node.append(icon("chat"));
  } else {
    const mark = element("i", { class: closesForGood ? "cross" : "arrow" });
    if (closesForGood) {
      mark.append(icon("close"));
    }
    decorate(mark, closesForGood ? css.closeButton : css.dropdownArrow);
    node.className = "bar";
    node.append(title, mark);
  }
  return {
    element: node,
    update(isMinimized: boolean, question: string) {
      const open = closesForGood ? labels.closeSurvey : labels.hideSurvey;
      const action = isMinimized ? labels.showSurvey : open;
      title.textContent = isMinimized ? question : "";
      node.setAttribute("aria-expanded", String(!isMinimized));
      if (display === "button") {
        node.title = action;
      } else {
        node.setAttribute(
          "aria-label",
          isMinimized && question ? `${action}: ${question}` : action
        );
      }
    },
  };
};
