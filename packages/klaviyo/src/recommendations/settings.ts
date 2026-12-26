import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

/** How the account wants its recommendations to look. */
export interface Design {
  css: string;
  labels: { addToCart: string; heading: string; soldOut: string };
  most: number;
  order: string[];
  showsCart: boolean;
  showsPrice: boolean;
  variables: [string, string][];
}

const usualOrder = ["image", "product-name", "price"];
const corners = new Map<Value, string>([
  ["curved", "8px"],
  ["rounded", "20px"],
  ["square", "2px"],
]);
const colorOf = (...values: Value[]) => {
  const color = values.map(textOf).find((value) => value !== undefined) ?? "";
  if (!color) {
    return "inherit";
  }
  return color.startsWith("#") ? color : `#${color}`;
};
const sides = (
  value: Value,
  usual: Record<"bottom" | "left" | "right" | "top", number>
) => {
  const given = fieldsOf(value);
  return {
    bottom: numberOf(given.bottom) ?? usual.bottom,
    left: numberOf(given.left) ?? usual.left,
    right: numberOf(given.right) ?? usual.right,
    top: numberOf(given.top) ?? usual.top,
  };
};

/** The width of a card when this many fit into the page. */
const widthOf = (page: number, count: number, gap: number, edges: number) =>
  Math.max(100, Math.floor((page - edges - (count - 1) * gap) / count));

export const readDesign = (
  settings: Fields,
  texts: Fields | undefined
): Design => {
  const own = fieldsOf(settings.embeddedProductRecs);
  const words = fieldsOf(texts?.customText);
  const button = fieldsOf(settings.button);
  const image = fieldsOf(own.imageSettings);
  const width = numberOf(image.width) ?? 240;
  const height = numberOf(image.height) ?? 240;
  const padding = sides(own.padding, {
    bottom: 28,
    left: 0,
    right: 0,
    top: 48,
  });
  const gap = numberOf(fieldsOf(own.productGridPadding).right) ?? 16;
  const edges = padding.left + padding.right;
  const font = textOf(own.fontFamily);
  const maximum = numberOf(own.maxWidth);
  const order = listOf(own.elementOrder).filter((part) => isText(part));
  return {
    css: textOf(own.customCss) ?? "",
    labels: {
      addToCart:
        textOf(words.addToCartButton) ||
        textOf(fieldsOf(settings.customText).addToCartButton) ||
        "Add to cart",
      heading:
        textOf(words.productRecsHeading) ||
        textOf(own.headingText) ||
        "You may also like",
      soldOut: "Sold out",
    },
    most: numberOf(own.maxProducts) ?? 4,
    order: Array.isArray(own.elementOrder) ? order : usualOrder,
    showsCart: own.showAddToCart !== false,
    showsPrice: own.showPrice !== false,
    variables: [
      [
        "padding",
        `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
      ],
      ["max-width", maximum === undefined ? "none" : `${maximum}px`],
      ["margin", maximum === undefined ? "0" : "auto"],
      [
        "font",
        font && font !== "inherit"
          ? `${JSON.stringify(font)}, sans-serif`
          : "inherit",
      ],
      ["gap", `${gap}px`],
      ["small", `${widthOf(375, 2, gap, edges)}px`],
      ["medium", `${widthOf(750, 3, gap, edges)}px`],
      ["large", `${width}px`],
      ["ratio", height > 0 ? `${width} / ${height}` : "1"],
      ["corner", corners.get(own.cardShape ?? "rounded") ?? "20px"],
      ["case", textOf(own.textCase) ?? "none"],
      [
        "text",
        colorOf(
          own.paragraphColor,
          fieldsOf(fieldsOf(settings.fonts).paragraphFont).fontColor,
          "1d1e20"
        ),
      ],
      ["heart-fill", colorOf(own.favoritesFillColor, "FFFFFF")],
      ["heart", colorOf(own.favoritesIconColor, button.color, "0b4bcb")],
      ["button-fill", colorOf(own.addToCartFillColor, button.color, "0b4bcb")],
      [
        "button-text",
        colorOf(own.addToCartTextColor, button.textColor, "FFFFFF"),
      ],
    ],
  };
};

/** Whether the account shows recommendations to this kind of visitor. */
export const isVisibleTo = (
  rule: Value,
  visitor: "anonymous" | "identified" | "logged-in"
) => {
  switch (rule) {
    case "HIDE_ALL": {
      return false;
    }
    case "LOGGED_IN": {
      return visitor === "logged-in";
    }
    case "LOGGED_IN_OR_IDENTIFIED": {
      return visitor !== "anonymous";
    }
    case "LOGGED_OUT": {
      return visitor !== "logged-in";
    }
    default: {
      return true;
    }
  }
};
