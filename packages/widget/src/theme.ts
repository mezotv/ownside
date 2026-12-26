export interface Theme {
  /** Accent used by launchers, headers and visitor messages. */
  accent?: string;
  background?: string;
  text?: string;
  fontFamily?: string;
  radius?: number;
  mode?: "light" | "dark" | "system";
}

const hex = /^#(?:[\da-f]{3}|[\da-f]{6})$/iu;
const rgb =
  /^rgba?\(\s*(?<red>\d{1,3})\s*,\s*(?<green>\d{1,3})\s*,\s*(?<blue>\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$/iu;
const font = /^[\w\s,"'-]{1,200}$/u;

/** Read a hex or rgb color. Anything else is rejected, so it cannot carry CSS. */
export const parseColor = (value: string) => {
  const text = value.trim();
  if (hex.test(text)) {
    const digits = text.slice(1);
    const full =
      digits.length === 3
        ? Array.from(digits, (digit) => digit + digit).join("")
        : digits;
    return [0, 2, 4].map((start) =>
      Number.parseInt(full.slice(start, start + 2), 16)
    );
  }
  const { blue, green, red } = rgb.exec(text)?.groups ?? {};
  if (red && green && blue) {
    return [red, green, blue].map((part) => Math.min(255, Number(part)));
  }
};

const luminance = (channels: readonly number[]) => {
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/** Choose black or white text, whichever has more contrast on this color. */
export const readableOn = (color: string) => {
  const channels = parseColor(color);
  if (!channels) {
    return "#ffffff";
  }
  const level = luminance(channels);
  return 1.05 / (level + 0.05) >= (level + 0.05) / 0.05 ? "#ffffff" : "#000000";
};

/** Turn a theme into custom properties. Invalid values are left out. */
export const themeVariables = (theme: Theme) => {
  const variables = new Map<string, string>();
  const setColor = (name: string, value: string | undefined) => {
    const channels = value === undefined ? undefined : parseColor(value);
    if (channels) {
      variables.set(name, `rgb(${channels.join(", ")})`);
    }
    return channels !== undefined;
  };
  if (setColor("--ownside-accent", theme.accent) && theme.accent) {
    variables.set("--ownside-on-accent", readableOn(theme.accent));
  }
  setColor("--ownside-background", theme.background);
  setColor("--ownside-text", theme.text);
  if (theme.fontFamily && font.test(theme.fontFamily)) {
    variables.set("--ownside-font", theme.fontFamily);
  }
  if (theme.radius !== undefined && Number.isFinite(theme.radius)) {
    variables.set(
      "--ownside-radius",
      `${Math.min(40, Math.max(0, theme.radius))}px`
    );
  }
  return variables;
};
