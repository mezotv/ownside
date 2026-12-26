import { isText, fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { contrast, isDark, validColor } from "./colors.js";
import type { SchedulerTheme } from "./settings.js";

const shade = "rgba(0, 0, 0, 0.5)";
const standard: Fields = {
  backgroundColor: "#f0f0f0",
  buttonBackgroundColor: "#000000",
  buttonTextColor: "#ffffff",
  loadingModalTextColor: "",
  textColor: "#000000",
};
export interface LoaderTheme {
  /** A font of the account that has to be loaded. */
  font: string | undefined;
  logo: string | undefined;
  properties: Record<string, string>;
}
export type Mode = "dark" | "light";

/** Turn a scheduler's theme setting into the one to use now. */
export const resolveMode = (theme: SchedulerTheme | null | undefined): Mode => {
  const choice = theme?.trim().toLowerCase();
  if (choice === "dark" || choice === "light") {
    return choice;
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

/** Colors for dark mode if the account chose none. */
const darken = (style: Fields): Fields => {
  if (isDark(validColor(style.backgroundColor))) {
    return { ...style, loadingModalTextColor: "" };
  }
  const base = "#2d2d2d";
  const button = validColor(style.buttonBackgroundColor);
  const isReadable = contrast(button, base) >= 2;
  return {
    ...style,
    backgroundColor: base,
    buttonBackgroundColor: isReadable ? button : "#ffffff",
    buttonTextColor: isReadable ? style.buttonTextColor : "#0a0a0a",
    loadingModalTextColor: "",
    textColor: "#ffffff",
  };
};
const overlays = (background: string, kind: Value) => {
  switch (kind) {
    case "page": {
      return [background || shade, "none"] as const;
    }
    case "none": {
      return ["transparent", "none"] as const;
    }
    case "blurred": {
      return ["rgba(0, 0, 0, 0.15)", "blur(8px)"] as const;
    }
    default: {
      return [shade, "none"] as const;
    }
  }
};

/** Read the account's colors for loading screens and messages. */
export const loaderTheme = (
  account: Fields | undefined,
  logo: string | undefined,
  mode: Mode
): LoaderTheme => {
  const light = account ?? standard;
  const style =
    mode === "dark"
      ? { ...light, ...(light.dark ? fieldsOf(light.dark) : darken(light)) }
      : light;
  const color = (name: string) =>
    validColor(style[name]) || String(standard[name] ?? "");
  const isPlain = !account && mode === "light";
  const background = isPlain ? "" : validColor(style.backgroundColor);
  const [overlay, blur] = overlays(background, style.loadingModalBackground);
  const { primaryFont } = style;
  const font =
    isText(primaryFont) &&
    /^[\d A-Za-z-]+$/u.test(primaryFont.trim()) &&
    primaryFont.trim() !== "Inter"
      ? primaryFont.trim()
      : undefined;
  return {
    font,
    logo: style.loadingModalUseBrandLogo === false ? undefined : logo,
    properties: {
      "--dft-modal-bg": background || "#fff",
      "--dft-modal-fg":
        validColor(style.loadingModalTextColor) ||
        (isDark(background) ? "#fafafa" : "#18181b"),
      "--dft-modal-font": "inherit",
      "--dft-modal-overlay": overlay,
      "--dft-modal-overlay-blur": blur,
      "--dft-scheduler-error-bg": color("backgroundColor"),
      "--dft-scheduler-error-button-bg": color("buttonBackgroundColor"),
      "--dft-scheduler-error-button-fg": color("buttonTextColor"),
      "--dft-scheduler-error-fg": color("textColor"),
      "--dft-scheduler-error-font": font ? `'${font}',Inter,sans-serif` : "",
    },
  };
};
