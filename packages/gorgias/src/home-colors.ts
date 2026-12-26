import { parseColor, readableOn } from "@ownside/widget/theme";

/** Hue in degrees, saturation and lightness from 0 to 1. */
const toHsl = (channels: readonly number[]) => {
  const [red = 0, green = 0, blue = 0] = channels.map((part) => part / 255);
  const high = Math.max(red, green, blue);
  const low = Math.min(red, green, blue);
  const range = high - low;
  const lightness = (high + low) / 2;
  if (range === 0) {
    return { hue: 0, lightness, saturation: 0 };
  }
  const sector = new Map([
    [blue, (red - green) / range + 4],
    [green, (blue - red) / range + 2],
    [red, (green - blue) / range + (green < blue ? 6 : 0)],
  ]);
  return {
    hue: (sector.get(high) ?? 0) * 60,
    lightness,
    saturation: range / (1 - Math.abs(2 * lightness - 1)),
  };
};
const fromHsl = (hue: number, saturation: number, lightness: number) => {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const step = (offset + hue / 30) % 12;
    const part =
      lightness - reach * Math.max(-1, Math.min(step - 3, 9 - step, 1));
    return Math.round(part * 255);
  };
  return `rgb(${channel(0)}, ${channel(8)}, ${channel(4)})`;
};
const onWhite = (channels: readonly number[], share: number) =>
  `rgb(${channels.map((part) => Math.round(255 + (part - 255) * share)).join(", ")})`;

export interface HomeColors {
  end: string;
  start: string;
  text: string;
}
const neutral: HomeColors = {
  end: "#f3f4f6",
  start: "#fafafa",
  text: "#424242",
};

/** The two colors behind the start page, taken from the color of the account. */
const backgroundOf = (channels: readonly number[]) => {
  const { hue, lightness, saturation } = toHsl(channels);
  const isGrey =
    (lightness <= 0.15 && saturation <= 0.3) ||
    (lightness >= 0.9 && saturation <= 0.1);
  if (isGrey) {
    return;
  }
  if (lightness <= 0.35 && saturation > 0.1) {
    // A dark color gets lighter at the top, so that it does not look black.
    const calm = saturation * 0.85;
    return {
      end: fromHsl(hue, calm, 0.22),
      start: fromHsl(hue, calm, 0.38),
    };
  }
  if (lightness >= 0.7 && saturation >= 0.1) {
    return { end: onWhite(channels, 0.7), start: onWhite(channels, 0.55) };
  }
  return {
    end: fromHsl(hue, saturation, Math.max(lightness - 0.12, 0.04)),
    start: fromHsl(hue, saturation, lightness),
  };
};

export const homeColors = (color: string): HomeColors => {
  const channels = parseColor(color);
  const background = channels && backgroundOf(channels);
  if (!background) {
    return neutral;
  }
  const isDark = readableOn(background.end) === "#ffffff";
  return { ...background, text: isDark ? "#ffffff" : neutral.text };
};
