import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import { safeMedia } from "@ownside/widget/urls";

import type { Block, Form } from "./data.js";

const font = "Arial, 'Helvetica Neue', Helvetica, sans-serif";
const body = {
  color: "#303B43",
  fontFamily: font,
  fontSize: 16,
  letterSpacing: 0,
};
const cross: Fields = {
  backgroundColor: "rgba(180, 187, 195, 0.65)",
  borderColor: "#FFFFFF",
  margin: { bottom: 8, left: 8, right: 8, top: 8 },
  size: 20,
  xColor: "#FFFFFF",
  xStroke: 2,
};

/** Klaviyo's look of a form that its author did not change. */
const formDefaults: Fields = {
  backgroundColor: "#FFFFFF",
  borderRadius: 2,
  borderWidth: 0,
  dismissButtonStyles: cross,
  focusColor: "#1C65AD",
  inputStyles: {
    border: {
      activeColor: "#000000",
      defaultColor: "#949596",
      errorColor: "#D0331F",
    },
    borderRadius: 2,
    inputBackgroundColor: "#FFFFFF",
    textStyles: {
      ...body,
      fontWeight: 400,
      height: 38,
      labelFontWeight: 700,
      placeholderColor: "#949596",
    },
  },
  margin: { bottom: 0, left: 0, right: 0, top: 0 },
  overlayColor: "rgba(20,20,20,0.6)",
  padding: { bottom: 20, left: 20, right: 20, top: 20 },
  richTextStyles: {
    body: { textColor: "#000000" },
    link: { color: "#0066cc", decoration: "underline" },
  },
  size: 450,
};
const teaserDefaults: Fields = {
  backgroundColor: "#FFFFFF",
  borderRadius: 4,
  dismissButtonStyles: { ...cross, backgroundColor: "#000000" },
  dropShadow: { blur: 30, color: "rgba(0,0,0,0.15)", enabled: true },
  margin: { bottom: 0, left: 0, right: 0, top: 0 },
};
const words = {
  alignment: "center",
  characterSpacing: 0,
  fontFamily: font,
  fontSize: 16,
  fontStyle: "normal",
  fontWeight: 400,
  lineHeight: "normal",
  textColor: "#000000",
};
const blockDefaults = {
  BUTTON: {
    backgroundColor: "#303B43",
    borderRadius: 2,
    borderWidth: 0,
    hoverBackgroundColor: "#000000",
    paddingBottom: 11,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 11,
    textStyles: { ...body, color: "#FFFFFF", fontWeight: 700 },
  },
  COUNTDOWN_TIMER: {
    cardColor: "#646464",
    textStyles: {
      color: "#000000",
      fontFamily: font,
      fontSize: 60,
      fontWeight: 700,
      labelFontSize: 12,
      labelFontWeight: 400,
    },
  },
  COUPON: {
    backgroundColor: "#EEEEEE",
    borderColor: "#000000",
    borderRadius: 2,
    borderStyle: "dashed",
    borderWidth: 2,
    paddingBottom: 16,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 16,
    textStyles: {
      color: "#000000",
      fontFamily: font,
      fontSize: 30,
      fontWeight: 700,
    },
  },
  REVIEWS: {
    quoteStyle: words,
    ratingStyle: {
      alignment: "center",
      characterSpacing: 0,
      color: "#F8BE00",
      emptyColor: "#EBEEEF",
      fontSize: 16,
    },
    reviewerNameStyle: { ...words, layout: "stacked" },
    verifiedBadgeStyle: { colorAsset: "blue", size: 10 },
  },
};
const hasDefaults = (type: string): type is keyof typeof blockDefaults =>
  type in blockDefaults;

/** Join settings. Later ones win, and records join member by member. */
export const merge = (...layers: Value[]): Fields => {
  const result: Fields = {};
  for (const layer of layers) {
    for (const [name, value] of Object.entries(fieldsOf(layer))) {
      if (isFields(value)) {
        result[name] = merge(result[name], value);
      } else if (value !== undefined && value !== null && value !== "") {
        result[name] = value;
      }
    }
  }
  return result;
};

export const formTheme = ({ styling }: Form) => merge(formDefaults, styling);
export const teaserTheme = (type: string, styling: Value) => {
  const size = { CIRCLE: 100, CORNER: 140 }[type] ?? 200;
  return merge(teaserDefaults, { size }, styling);
};

const overrides = (block: Block) => {
  const own = fieldsOf(block.styling.inputStyleOverrides);
  return own.enabled === true ? own : {};
};
/** The look of one block. Inputs start from the look that the form sets for them. */
export const blockTheme = (block: Block, form: Fields) =>
  merge(
    hasDefaults(block.type) ? blockDefaults[block.type] : form.inputStyles,
    block.styling,
    overrides(block)
  );

/** A number is a length in pixels. */
export const size = (value: Value) => {
  if (isNumber(value)) {
    return `${value}px`;
  }
  return isText(value) && /^\d+(?:\.\d+)?$/u.test(value) ? `${value}px` : value;
};
export const box = (value: Value) => {
  const { bottom, left, right, top } = fieldsOf(value);
  return [top, right, bottom, left].map((side) => size(side ?? 0)).join(" ");
};
export const paddingOf = (theme: Fields) =>
  box({
    bottom: theme.paddingBottom,
    left: theme.paddingLeft,
    right: theme.paddingRight,
    top: theme.paddingTop,
  });

/** Set styles from account data. The browser drops invalid values, and no value may load a file. */
export const paint = (
  node: ElementCSSInlineStyle,
  styles: Record<string, Value>
) => {
  for (const [name, value] of Object.entries(styles)) {
    const text = value === undefined || value === null ? "" : String(value);
    if (text && !/url\(|image-set\(|expression\(/iu.test(text)) {
      node.style.setProperty(name, text);
    }
  }
};

export const paintText = (node: ElementCSSInlineStyle, given: Value) => {
  const text = fieldsOf(given);
  paint(node, {
    color: text.color ?? text.textColor,
    "font-family": text.fontFamily,
    "font-size": size(text.fontSize),
    "font-style": text.fontStyle,
    "font-weight": text.fontWeight,
    "letter-spacing": size(text.letterSpacing ?? text.characterSpacing),
    "line-height": text.lineSpacing ?? text.lineHeight,
    "text-align": text.textAlignment,
    "text-decoration": text.textDecoration,
  });
};

export const paintBorder = (node: ElementCSSInlineStyle, theme: Fields) => {
  paint(node, {
    "border-color": theme.borderColor,
    "border-radius": size(theme.borderRadius),
    "border-style": theme.borderStyle,
    "border-width": size(theme.borderWidth),
  });
};

export const paintShadow = (node: ElementCSSInlineStyle, value: Value) => {
  const shadow = fieldsOf(value);
  if (shadow.enabled === true) {
    paint(node, {
      filter: `drop-shadow(${size(shadow.x ?? 0)} ${size(shadow.y ?? 0)} ${size(shadow.blur ?? 0)} ${shadow.color})`,
    });
  }
};

/** A background picture. Only encrypted addresses load. */
export const paintPicture = (node: ElementCSSInlineStyle, value: Value) => {
  const picture = fieldsOf(value);
  const url = isText(picture.url) ? safeMedia(picture.url) : undefined;
  if (!url) {
    return;
  }
  node.style.setProperty("background-image", `url(${JSON.stringify(url)})`);
  paint(node, {
    "background-position": `${picture.alignment ?? "center"} ${picture.verticalAlignment ?? "center"}`,
    "background-repeat": "no-repeat",
    "background-size":
      picture.position === "custom"
        ? size(picture.customWidth)
        : picture.position,
  });
};
