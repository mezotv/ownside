import { isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The longest question that the chat takes. */
export const longestQuestion = 140;
/** The counter appears when this many characters are left. */
const counterMargin = 21;
const helpText =
  "I’m here to help you find products. For customer support issues, please use the following resources.";
const addedText =
  "Your product has been added to the cart. Check out these recommended items to complement your purchase:";

export interface SupportLink {
  image?: string | undefined;
  link: string;
  name: string;
}
export interface DisclaimerLink {
  address: string;
  text: string;
}
/** How the account set up its Shopping Muse chat. */
export interface MuseSettings {
  addedToCart: string;
  /** Length at which the counter shows. */
  counterFrom: number;
  currency: string;
  disclaimer: string;
  disclaimerLinks: DisclaimerLink[];
  /** Selectors that the quick view leaves out of a product page. */
  hidden: string;
  isImageSearchOn: boolean;
  /** The layout with products on the first screen. */
  isNewLayout: boolean;
  isQuickViewOn: boolean;
  logo: string;
  name: string;
  placeholder: string;
  previousPriceField: string;
  priceField: string;
  priceFormat: string;
  quickViewDelay: number;
  searchIcon: string;
  secondaryText: string;
  similarAnswer: string;
  strategy: number;
  suggestions: string[];
  supportLinks: SupportLink[];
  supportText: string;
  /** Values for the `--dy-*` properties. */
  theme: [name: string, value: string][];
  titleField: string;
  welcome: string;
}

/** Templates name their values in braces. What is left of those is not set. */
const known = (value: Value) =>
  isText(value) && value && !/^\$\{.*\}$/u.test(value) ? value : undefined;
const isOn = (value: Value) => value === true || value === "true";

/** Make a color see-through: `#rgb`, `#rrggbb` or `rgb(…)`. */
export const withAlpha = (color: string, alpha: string) => {
  const digits = /^#(?<hex>[\da-f]{6}|[\da-f]{3})$/iu.exec(color)?.groups?.hex;
  if (digits) {
    const full =
      digits.length === 3
        ? [...digits].map((digit) => digit + digit).join("")
        : digits;
    const parts = [0, 2, 4].map((start) =>
      Number(`0x${full.slice(start, start + 2)}`)
    );
    return `rgba(${parts.join(", ")}, ${alpha})`;
  }
  const parts = /^rgb\((?<parts>\s*\d+\s*,\s*\d+\s*,\s*\d+\s*)\)$/u
    .exec(color)
    ?.groups?.parts?.split(",");
  return parts
    ? `rgba(${parts.map((part) => part.trim()).join(", ")}, ${alpha})`
    : color;
};

const themeOf = (given: Fields, isNewLayout: boolean) => {
  const main = known(given.color) ?? "#2b3bde";
  const alpha = String(given.alpha ?? "0.2");
  const colors: [string, string][] = [
    ["main-color", main],
    ["client-msg-color", known(given.secondaryColor) ?? withAlpha(main, alpha)],
    ["text-color", known(given.textColor) ?? "#68697B"],
    ["light", known(given.lightColor) ?? "#fff"],
    ["light2", known(given.light2Color) ?? "#F8F8FA"],
    ["light3", known(given.light3Color) ?? "#e4e8f0"],
    ["dark1", known(given.dark1Color) ?? "#212125"],
    ["dark2", known(given.dark2Color) ?? "#68697b"],
    ["dark3", known(given.dark3Color) ?? "#a4a4b6"],
    ["disabled", known(given.disabledColor) ?? "#9D9EA1"],
    ["font-family", (isNewLayout && known(given.font)) || "Inter"],
  ];
  return colors.map(([name, value]): [string, string] => [
    `--dy-${name}`,
    value,
  ]);
};
const supportLinksOf = (given: Fields) =>
  [0, 1, 2, 3, 4].flatMap((index): SupportLink[] => {
    const link = known(given[`customerCareListLink_${index}`]);
    return link
      ? [
          {
            image: known(given[`customerCareListImage_${index}`]),
            link,
            name: known(given[`customerCareListLinkName_${index}`]) ?? "",
          },
        ]
      : [];
  });
const suggestionsOf = (given: Fields, isNewLayout: boolean) =>
  (isNewLayout ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4]).flatMap(
    (index) => known(given[`suggestion${index}`]) ?? []
  );

export const readMuseSettings = (given: Fields): MuseSettings => {
  const isNewLayout = given.isNewLayout !== "false";
  const hidden = given.elementsToHide;
  return {
    addedToCart: known(given.addToCartResponse) ?? addedText,
    counterFrom:
      Number(known(given.maxChartsLimit) ?? longestQuestion) - counterMargin,
    currency: known(given.currencySymbol) ?? "$",
    disclaimer: known(given.disclaimer) ?? "",
    disclaimerLinks: [1, 2].flatMap((index): DisclaimerLink[] => {
      const address = known(given[`disclaimerUrl${index}`]);
      const text = known(given[`disclaimerText${index}`]);
      return address && text ? [{ address, text }] : [];
    }),
    hidden: isText(hidden) ? hidden : listOf(hidden).map(String).join(", "),
    isImageSearchOn: isOn(given.isSearchByImageEnabled),
    isNewLayout,
    isQuickViewOn: isOn(given.isQuickViewEnabled),
    logo: known(given.image) ?? "",
    name: known(given.name) ?? "",
    placeholder: known(given.placeholderText) ?? "",
    previousPriceField: known(given.previousPriceColumn) ?? "",
    priceField: known(given.price) ?? "price",
    priceFormat: known(given.priceFormat) ?? "integer, ltr",
    quickViewDelay: Number(known(given.quickViewLoaderDuration)) || 1,
    searchIcon: known(given.searchByImageIcon) ?? "",
    secondaryText: known(given.secondaryProductText) ?? "",
    similarAnswer: known(given.similarItemsResponse) ?? "",
    strategy: Number(known(textOf(given.selectedStrategy))) || 0,
    suggestions: suggestionsOf(given, isNewLayout),
    supportLinks: supportLinksOf(given),
    supportText: known(given.customerCareResponse) ?? helpText,
    theme: themeOf(given, isNewLayout),
    titleField: known(given.primaryProductText) ?? "name",
    welcome: known(given.welcomeMessage) ?? "",
  };
};

/** Write a price as the account wants it: `decimal` or `integer`, `ltr` or `rtl`. */
export const priceText = (
  value: Value,
  { currency, priceFormat }: Pick<MuseSettings, "currency" | "priceFormat">
) => {
  const amount = Number(String(value ?? "").replaceAll(",", "") || Number.NaN);
  if (Number.isNaN(amount)) {
    return "";
  }
  const digits = priceFormat.includes("decimal") ? 2 : 0;
  const [whole = "", ...rest] = (digits ? amount : Math.floor(amount))
    .toFixed(digits)
    .split(".");
  const number = [whole.replaceAll(/\B(?=(?:\d{3})+$)/gu, ","), ...rest].join(
    "."
  );
  return priceFormat.includes("rtl")
    ? `${number}${currency}`
    : `${currency}${number}`;
};
