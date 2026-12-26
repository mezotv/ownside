import { every } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFields, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Block } from "./data.js";
import { paint, paintText, size } from "./theme.js";

const lengths = { days: 86_400, hours: 3600, minutes: 60, seconds: 1 } as const;
type Unit = keyof typeof lengths;
const units = ["days", "hours", "minutes", "seconds"] as const;
const labels = {
  double_char: { days: "DD", hours: "HH", minutes: "MM", seconds: "SS" },
  full: {
    days: "days",
    hours: "hours",
    minutes: "minutes",
    seconds: "seconds",
  },
  shortened: { days: "days", hours: "hrs", minutes: "mins", seconds: "secs" },
  single_char: { days: "D", hours: "H", minutes: "M", seconds: "S" },
} as const;
const isFormat = (name: string): name is keyof typeof labels => name in labels;

/** The end, as a time in milliseconds. A variable timer starts when it shows. */
const readEnd = (data: Fields) => {
  const { fixed, variable } = fieldsOf(data.date);
  if (data.dateType === "fixed" && isFields(fixed)) {
    const text = textOf(fixed.utcIsoString) ?? "";
    // The visitor's own clock counts when the text names no zone.
    return Date.parse(
      fixed.visitorLocal === true ? text.replace(/Z$/u, "") : text
    );
  }
  const { days, hours, minutes } = fieldsOf(variable);
  const seconds =
    (numberOf(days) ?? 0) * lengths.days +
    (numberOf(hours) ?? 0) * lengths.hours +
    (numberOf(minutes) ?? 0) * lengths.minutes;
  return Date.now() + seconds * 1000;
};

const split = (total: number): Record<Unit, number> => ({
  days: Math.floor(total / lengths.days),
  hours: Math.floor((total % lengths.days) / lengths.hours),
  minutes: Math.floor((total % lengths.hours) / lengths.minutes),
  seconds: total % lengths.minutes,
});

export const buildCountdown = (
  { data }: Block,
  theme: Fields,
  signal: AbortSignal
) => {
  const text = fieldsOf(theme.textStyles);
  const animation = textOf(data.timerAnimation) ?? "none";
  const node = element("div", {
    class: `${textOf(data.classname) || "klaviyo-countdown"} timer ${/^\w+$/u.test(animation) ? animation : ""}`,
    role: "timer",
  });
  paintText(node, text);
  paint(node, {
    "--kl-card": data.clockFace === "flip" ? theme.cardColor : undefined,
    "--kl-label-size": size(text.labelFontSize),
    "--kl-label-weight": text.labelFontWeight,
  });
  const format = textOf(data.labelFormat) ?? "";
  const names = labels[isFormat(format) ? format : "full"];
  const cells = units.map((unit) => {
    const value = element("span", { class: "digits" });
    const cell = element(
      "span",
      { class: "cell" },
      value,
      element("span", { class: "unit" }, names[unit])
    );
    return { cell, unit, value };
  });
  node.append(
    element("span", { class: "klaviyo-sr-only" }, "Countdown ends in:"),
    ...cells.map(({ cell }) => cell)
  );
  const end = readEnd(data);
  const update = () => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000) || 0);
    const parts = split(left);
    for (const { cell, unit, value } of cells) {
      value.textContent = String(parts[unit]).padStart(2, "0");
      // Leading units without a value take no room.
      cell.hidden =
        (unit === "days" && parts.days === 0) ||
        (unit === "hours" && parts.days === 0 && parts.hours === 0);
    }
    return left;
  };
  update();
  const stop = every(signal, 1000, () => {
    if (update() === 0) {
      stop();
    }
  });
  return node;
};
