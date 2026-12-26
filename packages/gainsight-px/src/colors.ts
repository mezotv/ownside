import type { Value } from "@ownside/core/values";
import { isPresent, textOf } from "@ownside/core/values";

const channels = (color: string) => {
  const digits = color.replace("#", "");
  return [0, 2, 4].map((start) =>
    Number(`0x${digits.slice(start, start + 2)}`)
  );
};
/** Write a color such as `#112233` with an opacity from 0 to 1. */
export const withOpacity = (color: Value, opacity: number) =>
  `rgba(${channels(textOf(color) ?? "").join(",")},${opacity})`;
/** The opacity that a percentage stands for. An absent one means opaque. */
export const opacityOf = (percent: Value) =>
  isPresent(percent) && percent !== "" ? Number(percent) / 100 : 1;
/** Whether light text reads better on a color. */
export const isDark = (color: Value) => {
  const [red = 0, green = 0, blue = 0] = channels(textOf(color) ?? "");
  return (red + green + blue) / 3 < 128;
};
