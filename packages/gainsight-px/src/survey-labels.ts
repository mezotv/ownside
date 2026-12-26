import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import { box } from "./survey-parts.js";
import { markTabbable } from "./tabbing.js";

const createLabel = (value: Value, colors: Fields, signal: AbortSignal) => {
  const { id, text } = fieldsOf(value);
  const element = box("px-survey-label", [], String(text));
  const { style } = element;
  let isSelected = false;
  const color = () => {
    const [ink, border, fill] = isSelected
      ? [
          colors.selectedTextColor,
          colors.selectedBorderColor,
          colors.selectedFillColor,
        ]
      : [colors.textColor, colors.borderColor, colors.fillColor];
    style.color = String(ink);
    style.borderColor = String(border);
    style.backgroundColor = String(fill);
  };
  style.borderRadius = `${String(colors.cornerRadius)}px`;
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", String(text));
  markTabbable(element);
  color();
  element.addEventListener(
    "click",
    () => {
      isSelected = !isSelected;
      color();
    },
    { signal }
  );
  return { element, selected: () => (isSelected ? [id] : []) };
};

/** Short answers that belong to a score, such as "Slow" for a low one. */
export const createLabels = (setting: Value, signal: AbortSignal) => {
  const colors = fieldsOf(setting);
  const container = box("px-survey-labels");
  const ranges = colors.enabled
    ? listOf(colors.ranges).map((value) => {
        const { fromScore, labels, toScore } = fieldsOf(value);
        return {
          from: Number(fromScore),
          labels: listOf(labels).map((label) =>
            createLabel(label, colors, signal)
          ),
          to: Number(toScore),
        };
      })
    : [];
  let current = colors.singleList ? ranges[0] : undefined;
  return {
    assignTabs: (start: number) => {
      const all = ranges.flatMap(({ labels }) => labels);
      for (const [index, { element }] of all.entries()) {
        element.tabIndex = start + index;
      }
      return start + all.length;
    },
    container,
    selected: () => current?.labels.flatMap((label) => label.selected()) ?? [],
    show: (score: number) => {
      if (!colors.enabled) {
        return;
      }
      if (!colors.singleList) {
        current =
          ranges.find(({ from, to }) => from <= score && to >= score) ??
          current;
      }
      container.replaceChildren(
        ...(current?.labels.map(({ element }) => element) ?? [])
      );
      container.classList.add("px-labels-show");
    },
  };
};
