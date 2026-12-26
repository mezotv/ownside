import { parseColor } from "@ownside/widget/theme";

type Channels = readonly number[];

/** The least contrast between a text and its ground that is easy to read. */
const readable = 4.5;

const luminance = (channels: Channels) => {
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (first: Channels, second: Channels) => {
  const levels = [luminance(first), luminance(second)];
  return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05);
};
const mix = (from: Channels, to: Channels, share: number) =>
  from.map((channel, index) => {
    const target = to[index] ?? channel;
    return Math.round(channel + (target - channel) * share);
  });

/** Whether a text in the first color is easy to read on the second one. */
export const isReadable = (text: string, ground: string) => {
  const [first, second] = [parseColor(text), parseColor(ground)];
  return !first || !second || contrast(first, second) >= readable;
};

const modes = {
  dark: {
    end: [255, 255, 255],
    grounds: [
      [24, 26, 30],
      [31, 41, 55],
    ],
  },
  light: {
    end: [0, 0, 0],
    grounds: [
      [255, 255, 255],
      [249, 250, 251],
    ],
  },
};
/** The strongest wash of its own color that a button can have behind its text. */
const wash = 0.1;

/** Bring the color of the account closer to black or white until it works as a text color. */
export const textColorOf = (color: string, mode: "dark" | "light") => {
  const channels = parseColor(color);
  if (!channels) {
    return;
  }
  const { end, grounds } = modes[mode];
  const [plain = end] = grounds;
  for (let step = 0; step < 255; step += 1) {
    const text = mix(channels, end, step / 255);
    const places = [...grounds, mix(plain, text, wash)];
    if (places.every((place) => contrast(text, place) >= readable)) {
      return `rgb(${text.join(", ")})`;
    }
  }
  return `rgb(${end.join(", ")})`;
};
