import {
  fieldsOf,
  isNumber,
  isPresent,
  isText,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { positionOf } from "./privacy-settings.js";
import type { BannerSetting } from "./privacy-settings.js";

/** Rounded, square and pill, as HubSpot numbers them. */
const boxCorners = ["12px", "0", "0"];
const buttonCorners = ["0.5em", "0", "3em"];
const insets = [
  ["32px 0 auto 0", "0"],
  ["auto 0 32px 0", "0"],
  ["auto auto 32px 32px", "0"],
  ["auto 32px 32px auto", "0"],
  ["50% 0 auto 0", "-50%"],
] as const;

const colors = [
  ["color", "bannerColor"],
  ["text-color", "bannerTextColor"],
  ["settings-text-color", "bannerSettingsButtonTextColor"],
  ["modal-color", "modalColor"],
  ["modal-text-color", "modalTextColor"],
  // HubSpot's own style sheet spells this name in the same way.
  ["modal-cateogry-color", "modalCategoryColor"],
  ["modal-category-text-color", "modalCategoryTextColor"],
  ["modal-toggle-on-color", "modalCategoryToggleOnColor"],
  ["modal-toggle-off-color", "modalCategoryToggleOffColor"],
  ["font-family", "fontFamily"],
] as const;
const sizes = [
  ["width", "bannerWidth"],
  ["padding", "bannerPadding"],
  ["modal-padding", "modalContainerPadding"],
  ["modal-width", "modalWidth"],
  ["font-size", "fontSize"],
] as const;
const corners = [
  ["corners", "bannerCorners", boxCorners],
  ["button-corners", "bannerButtonCorners", buttonCorners],
  ["modal-corners", "modalCorners", boxCorners],
  ["modal-button-corners", "modalButtonCorners", buttonCorners],
  ["modal-category-corners", "modalCategoryCorners", boxCorners],
] as const;
const buttons = [
  ["accept", "bannerAcceptButtonStyle"],
  ["decline", "bannerDeclineButtonStyle"],
  ["modal-accept", "modalAcceptButtonStyle"],
  ["modal-decline", "modalDeclineButtonStyle"],
  ["modal-save", "modalSaveSettingsButtonStyle"],
] as const;

const placeRules = (position: number) => {
  const [inset, shift] = insets[position] ?? insets[0];
  return new Map([
    ["inset", inset],
    ["translate-y", shift],
  ]);
};
const closeRule = (value: Value) => (value ? "flex" : "none");
const css = (rules: Map<string, string>) =>
  [...rules]
    // A declaration that ends early could add rules of its own.
    .filter(([, value]) => !/[;{}]/u.test(value))
    .map(([name, value]) => `--hs-banner-${name}:${value}`)
    .join(";");

/** Variables for the look that an account designed in HubSpot. */
export const customLook = (look: Fields) => {
  const rules = new Map<string, string>();
  const put = (name: string, value: Value) => {
    const text = textOf(value);
    if (text) {
      rules.set(name, text);
    }
  };
  for (const [name, key] of colors) {
    put(name, look[key]);
  }
  for (const [name, key] of sizes) {
    const { number, units } = fieldsOf(look[key]);
    if ((isNumber(number) || isText(number)) && isText(units)) {
      rules.set(name, `${number}${units}`);
    }
  }
  for (const [name, key, choices] of corners) {
    const choice = look[key];
    put(name, isNumber(choice) ? choices[choice] : undefined);
  }
  for (const [name, key] of buttons) {
    const { borderColor, color, textColor } = fieldsOf(look[key]);
    put(`${name}-color`, color);
    put(`${name}-text-color`, textColor);
    put(`${name}-border-color`, borderColor);
  }
  if (isPresent(look.showCloseButton)) {
    rules.set("close-button-display", closeRule(look.showCloseButton));
  }
  const place = isPresent(look.position)
    ? placeRules(positionOf(look.position))
    : [];
  return css(new Map([...rules, ...place]));
};

/** Variables for the three settings of an older banner. */
export const simpleLook = ({
  accentColor,
  position,
  showClose,
}: BannerSetting) =>
  css(
    new Map([
      ...(accentColor ? [["accentColor", accentColor] as const] : []),
      ...placeRules(position),
      ["close-button-display", closeRule(showClose)],
    ])
  );
