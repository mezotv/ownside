import { element, icon } from "@ownside/widget/dom";
import { accountMarkup } from "@ownside/widget/markup";
import { safeLink } from "@ownside/widget/urls";

import { textOf } from "./values.js";
import type { Properties } from "./values.js";

const interactive =
  "form,input,button,select,textarea,style,video,audio,template";
/** Show text that the account may have written as HTML. */
export const describe = (className: string, text: string, isPlain: boolean) => {
  const node = element("p", { class: className });
  if (isPlain) {
    node.textContent = text;
    return node;
  }
  const content = accountMarkup(text);
  for (const item of content.querySelectorAll(interactive)) {
    item.remove();
  }
  for (const link of content.querySelectorAll("a")) {
    link.relList.add("noopener");
  }
  node.append(content);
  return node;
};

export const closeButton = (onClose: () => void) => {
  const button = element("button", {
    "aria-label": "Close survey",
    class: "form-cancel",
    type: "button",
  });
  button.append(icon("close"));
  button.addEventListener("click", onClose);
  return button;
};

const branding = () =>
  element(
    "a",
    {
      class: "footer-branding",
      href: "https://posthog.com/surveys?utm_source=survey-footer",
      rel: "noopener",
      target: "_blank",
    },
    "Survey by PostHog"
  );

export interface ActionOptions {
  appearance: Properties;
  hidesSubmit?: boolean;
  label: string;
  link?: string | undefined;
  onBack?: (() => void) | undefined;
  onSkip?: (() => void) | undefined;
  onSubmit: () => void;
}
/** Create the buttons below a question. */
export const createActions = ({
  appearance,
  hidesSubmit = false,
  label,
  link,
  onBack,
  onSkip,
  onSubmit,
}: ActionOptions) => {
  const submit = element(
    "button",
    { class: "form-submit", type: "button" },
    label
  );
  submit.addEventListener("click", () => {
    const address = link && safeLink(link);
    if (address) {
      window.open(address);
    }
    onSubmit();
  });
  const row = element("div", { class: "form-buttons" });
  if (onBack) {
    const back = element(
      "button",
      {
        "aria-label": "Go to previous question",
        class: "form-back",
        type: "button",
      },
      textOf(appearance.backButtonText) || "Back"
    );
    back.addEventListener("click", onBack);
    row.append(back);
  }
  if (!hidesSubmit) {
    row.append(submit);
  }
  const node = element("div", { class: "bottom-section" }, row);
  if (onSkip) {
    const skip = element(
      "button",
      { class: "form-skip", type: "button" },
      textOf(appearance.skipButtonText) || "Skip"
    );
    skip.addEventListener("click", onSkip);
    node.append(skip);
  }
  if (!appearance.whiteLabel) {
    node.append(branding());
  }
  return {
    node,
    setEnabled(enabled: boolean) {
      submit.disabled = !enabled;
    },
  };
};

const svgNamespace = "http://www.w3.org/2000/svg";
const draw = (paths: readonly string[], isMirrored = false) => {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "3");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (isMirrored) {
    svg.setAttribute("transform", "rotate(180)");
  }
  for (const line of paths) {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", line);
    svg.append(path);
  }
  return svg;
};
const outline = "M24 5a19 19 0 1 0 0 38a19 19 0 1 0 0-38z";
const eyes = "M17 19v.1M31 19v.1";
/** Draw a face. The curve runs from -8, very sad, to 8, very happy. */
const face = (curve: number) =>
  draw([outline, eyes, `M15 ${30 - curve / 3}q9 ${curve} 18 0`]);
const thumb = [
  "M9 21h6v19h-6z",
  "M15 22l8-14c3 0 4 2 4 4l-1 8h11c2 0 3 2 3 4l-3 13c0 2-2 3-4 3h-18",
];
/** Pictures for a rating question, from the first answer to the last. */
export const ratingPictures = (scale: number) => {
  switch (scale) {
    case 2: {
      return [draw(thumb), draw(thumb, true)];
    }
    case 3: {
      return [face(-6), face(0), face(6)];
    }
    case 5: {
      return [face(-9), face(-5), face(0), face(5), face(9)];
    }
    default: {
      return [];
    }
  }
};
