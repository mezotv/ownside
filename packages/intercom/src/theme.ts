import { numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Theme } from "@ownside/widget/theme";

const defaultLayer = 2_147_483_000;

export const themeOf = (settings: Fields, launcher: Fields): Theme => {
  const accent =
    textOf(settings.background_color) ??
    textOf(settings.action_color) ??
    textOf(launcher.color);
  const mode = textOf(settings.theme_mode) ?? textOf(launcher.theme_mode);
  return {
    mode: mode === "dark" || mode === "system" ? mode : "light",
    ...(accent && { accent }),
  };
};
export const layerOf = (settings: Fields, launcher: Fields) =>
  numberOf(settings.z_index) ?? numberOf(launcher.z_index) ?? defaultLayer;
