import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFields, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { BlockContext } from "./context.js";
import type { Block } from "./data.js";
import { blockTheme, paint, paintText, size } from "./theme.js";

const most = 5;
const symbols = { circle: "●", heart: "♥", star: "★" };
const isSymbol = (name: string): name is keyof typeof symbols =>
  name in symbols;
const badges =
  "https://d3k81ch9hvuctc.cloudfront.net/assets/email/review-block/verified";

const buildRating = (rating: number, style: Fields) => {
  const name = textOf(style.shape) ?? "";
  const symbol = symbols[isSymbol(name) ? name : "star"];
  const node = element("div", {
    "aria-label": `${rating} out of ${most}`,
    class: "rating",
    role: "img",
  });
  for (let index = 0; index < most; index += 1) {
    const mark = element("span", { "aria-hidden": "true" }, symbol);
    paint(mark, {
      color: index < rating ? style.color : style.emptyColor,
    });
    node.append(mark);
  }
  paint(node, {
    "font-size": size(style.fontSize),
    gap: size(style.characterSpacing),
    "justify-content": style.alignment,
  });
  return node;
};

const buildBadge = (style: Fields) => {
  const color = textOf(style.colorAsset);
  const isTinted = color === "dark" || color === "light";
  const length = numberOf(style.size) ?? 10;
  return element("img", {
    alt: "Verified",
    class: "verified",
    height: length,
    src: `${badges}${isTinted ? `-${color}` : ""}.png`,
    width: length,
  });
};

/** Quote one customer. The author of the form picked the review. */
export const buildReview = (block: Block, context: BlockContext) => {
  const { data } = block;
  if (!isFields(data.reviewData)) {
    return;
  }
  const { author, content, rating, verified } = data.reviewData;
  const { showAuthor, showRating, showVerified } = fieldsOf(
    data.reviewDisplayOptions
  );
  const { quoteStyle, ratingStyle, reviewerNameStyle, verifiedBadgeStyle } =
    blockTheme(block, context.theme);
  const node = element("div", {
    class: `review ${textOf(data.classname) || "klaviyo-form-reviews"}`,
  });
  if (showRating !== false) {
    node.append(buildRating(numberOf(rating) ?? most, fieldsOf(ratingStyle)));
  }
  const quote = element("span", {}, "“", textOf(content), "”");
  const words = element("div", {}, quote);
  paintText(words, quoteStyle);
  paint(words, { "text-align": fieldsOf(quoteStyle).alignment });
  const name = showAuthor === false ? "" : textOf(author);
  if (name) {
    const style = fieldsOf(reviewerNameStyle);
    const isStacked = style.layout === "stacked";
    const label = element("span", {}, isStacked ? name : `- ${name}`);
    const by = element("span", { class: "author" }, label);
    if (showVerified !== false && verified === true) {
      by.append(buildBadge(fieldsOf(verifiedBadgeStyle)));
    }
    paintText(by, style);
    paint(by, {
      display: isStacked ? "flex" : undefined,
      "justify-content": style.alignment,
    });
    words.append(...(isStacked ? [] : [" "]), by);
  }
  node.append(words);
  return node;
};
