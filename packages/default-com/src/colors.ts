import { isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const notation = /^(?:#[\da-f]{3,8}|(?:hsl|rgb)a?\([\d\s%,./]+\)|[a-z]+)$/iu;

/** Accept a color in a common CSS notation. */
export const validColor = (value: Value) => {
  const color = isText(value) ? value.trim() : "";
  return notation.test(color) && CSS.supports("color", color) ? color : "";
};

interface Channels {
  alpha: number;
  blue: number;
  green: number;
  red: number;
}
/** Let the browser convert any notation to numbers. */
const channelsOf = (color: string): Channels | undefined => {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context || !validColor(color)) {
    return undefined;
  }
  context.fillStyle = color;
  const text = context.fillStyle;
  const parts = text.startsWith("#")
    ? [1, 3, 5].map((index) =>
        Number.parseInt(text.slice(index, index + 2), 16)
      )
    : (text.match(/[\d.]+/gu)?.map(Number) ?? []);
  const [red = 0, green = 0, blue = 0, alpha = 1] = parts;
  return { alpha, blue, green, red };
};

export const isDark = (color: string) => {
  const channels = channelsOf(color);
  // The perceived brightness that the YIQ color space defines.
  return (
    channels !== undefined &&
    (channels.red * 299 + channels.green * 587 + channels.blue * 114) / 1000 <
      128
  );
};
const luminance = (channels: number[]) => {
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
};
/** The WCAG contrast ratio of a color that lies on another one. */
export const contrast = (color: string, base: string) => {
  const top = channelsOf(color);
  const under = channelsOf(base);
  if (!top || !under) {
    return 1;
  }
  const below = [under.red, under.green, under.blue];
  const mixed = [top.red, top.green, top.blue].map(
    (channel, index) =>
      channel * top.alpha + (below[index] ?? 0) * (1 - top.alpha)
  );
  const [light = 0, dark = 0] = [luminance(mixed), luminance(below)].toSorted(
    (first, second) => second - first
  );
  return (light + 0.05) / (dark + 0.05);
};
