import type { Fields } from "@ownside/core/values";

import { drawStar, drawThumb } from "./survey-drawings.js";
import { box, onPress, paint } from "./survey-parts.js";
import type { SurveyContext } from "./survey-parts.js";

/** The buttons of a question that ends in one score. */
export interface ScoreChoices {
  /** Give the buttons their places in the order of the Tab key. */
  assignTabs: (start: number) => number;
  elements: (HTMLElement | SVGElement)[];
  /** Mark one button and unmark the others. */
  select: (index: number) => void;
}
export type DrawChoices = (
  fields: Fields,
  context: SurveyContext,
  onPick: (index: number) => void
) => ScoreChoices;

const inOrder = (elements: Element[]) => (start: number) => {
  for (const [index, element] of elements.entries()) {
    element.setAttribute("tabindex", String(start + index));
  }
  return start + elements.length;
};

/** Buttons with numbers, as NPS and CES have them. */
export const numberChoices =
  (first: number, count: number): DrawChoices =>
  (fields, context, onPick) => {
    const restore = (button: HTMLElement, index: number) => {
      paint(button, fields, "buttons");
      // PX reads the position here, not the number on the button.
      button.setAttribute("aria-label", String(index));
    };
    const elements = Array.from({ length: count }, (_, index) => {
      const score = String(first + index);
      const button = box("apt-survey-choice", [], score);
      restore(button, index);
      button.setAttribute("role", "button");
      button.setAttribute("aria-label", score);
      onPress(button, () => onPick(index), context);
      return button;
    });
    let current: number | undefined;
    return {
      assignTabs: inOrder(elements),
      elements,
      select: (index) => {
        const previous = current === undefined ? undefined : elements[current];
        if (previous && current !== undefined) {
          restore(previous, current);
        }
        current = index;
        const button = elements[index];
        if (button) {
          paint(button, fields, "selectedButtons", "buttonsBorderRadius");
          button.setAttribute("aria-label", `${first + index} selected`);
        }
      },
    };
  };

const starsOf = (index: number) =>
  `${index + 1} ${index === 0 ? "star" : "stars"}`;
/** Say which of the stars or faces is selected. */
const announce = (elements: HTMLElement[], selected: number) => {
  for (const [index, element] of elements.entries()) {
    const isSelected = index === selected;
    const verb = index === 0 ? "is" : "are";
    element.dataset.selected = String(isSelected);
    element.setAttribute(
      "aria-label",
      isSelected ? `${starsOf(index)} ${verb} selected` : starsOf(index)
    );
  }
};
const createPicture = (
  index: number,
  context: SurveyContext,
  onPick: (index: number) => void
) => {
  const button = box();
  button.setAttribute("role", "button");
  button.setAttribute("aria-label", String(index));
  onPress(button, () => onPick(index), context);
  return button;
};
const colorStar = (button: Element, fields: Fields, name: string) => {
  const border = String(fields[`${name}BorderColor`]);
  const width = String(fields[`${name}BorderWidth`]);
  const [group] = button.querySelectorAll("g");
  const [line] = button.querySelectorAll("path");
  const middle = button.querySelector("polygon");
  if (!group || !line || !middle) {
    return;
  }
  middle.style.fill = String(fields[`${name}BackgroundColor`]);
  line.setAttribute("stroke-width", width);
  line.setAttribute("stroke", border);
  group.style.fill = border;
  group.setAttribute("stroke-width", width);
};
export const starChoices: DrawChoices = (fields, context, onPick) => {
  const elements = Array.from({ length: 5 }, (_, index) => {
    const button = createPicture(index, context, onPick);
    button.append(drawStar());
    colorStar(button, fields, "buttons");
    button.setAttribute("aria-label", starsOf(index));
    return button;
  });
  return {
    assignTabs: inOrder(elements),
    elements,
    select: (index) => {
      for (const [place, button] of elements.entries()) {
        const name = place <= index ? "selectedButtons" : "buttons";
        colorStar(button, fields, name);
      }
      announce(elements, index);
    },
  };
};

const faces = ["unsatisfied", "neutral", "satisfied"] as const;
const moods = ["negativeButton", "neutralButton", "positiveButton"] as const;
export type Face = (typeof faces)[number];
export type LoadFace = (name: Face, onLoaded: (face: Element) => void) => void;

const colorFace = (button: Element, fields: Fields, name: string) => {
  const circle = button.querySelector<SVGElement>("svg #Oval");
  if (!circle) {
    return;
  }
  const border = String(fields[`${name}BorderColor`]);
  circle.style.fill = String(fields[`${name}BackgroundColor`]);
  circle.setAttribute("stroke-width", String(fields[`${name}BorderWidth`]));
  circle.setAttribute("stroke", border);
  for (const line of button.querySelectorAll("[data-border-color]")) {
    line.setAttribute("stroke", border);
    line.setAttribute("fill", border);
  }
};
/** Three faces. PX keeps their drawings in files, which load as data. */
export const faceChoices =
  (load: LoadFace): DrawChoices =>
  (fields, context, onPick) => {
    const elements = faces.map((face, index) => {
      const button = createPicture(index, context, onPick);
      load(face, (picture) => {
        button.append(picture);
        colorFace(button, fields, moods[index] ?? "");
        button.setAttribute("aria-label", `${index + 1} ${face}`);
      });
      // A face that is known already keeps the position as its label.
      button.setAttribute("aria-label", String(index));
      return button;
    });
    return {
      assignTabs: inOrder(elements),
      elements,
      select: (index) => {
        for (const [place, button] of elements.entries()) {
          const name =
            place === index ? "selectedButtons" : (moods[place] ?? "");
          colorFace(button, fields, name);
        }
        announce(elements, index);
      },
    };
  };

/** Thumbs down and up. Each has a second drawing for when it is selected. */
export const thumbChoices: DrawChoices = (fields, context, onPick) => {
  const pairs = [false, true].map((isUp, index) => {
    const label = isUp ? "positive" : "negative";
    const plain = drawThumb(fields, `${label}Button`, isUp, label);
    const chosen = drawThumb(
      fields,
      "selectedButtons",
      isUp,
      `${label} selected`
    );
    onPress(plain, () => onPick(index), context);
    chosen.classList.add("apt-hidden");
    return { chosen, plain };
  });
  return {
    assignTabs: (start) => {
      for (const [index, { chosen, plain }] of pairs.entries()) {
        plain.setAttribute("tabindex", String(start + index));
        chosen.setAttribute("tabindex", String(start + index));
      }
      return start + pairs.length;
    },
    elements: pairs.flatMap(({ chosen, plain }) => [plain, chosen]),
    select: (selected) => {
      for (const [index, { chosen, plain }] of pairs.entries()) {
        plain.classList.toggle("apt-hidden", index === selected);
        chosen.classList.toggle("apt-hidden", index !== selected);
      }
    },
  };
};
