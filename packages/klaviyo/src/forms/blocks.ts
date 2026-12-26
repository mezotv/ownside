import type { Value } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isPresent,
  isText,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { BlockContext } from "./context.js";
import { buildCountdown } from "./countdown.js";
import { buildCounter } from "./counter.js";
import type { Block } from "./data.js";
import { buildField, isField } from "./fields.js";
import { buildReview } from "./reviews.js";
import { paintRich, renderRich } from "./rich.js";
import { buildScratchCard } from "./scratch.js";
import {
  blockTheme,
  box,
  merge,
  paddingOf,
  paint,
  paintBorder,
  paintShadow,
  paintText,
  size,
} from "./theme.js";
import { buildTrackingConsent } from "./tracking-consent.js";
import { isVisible } from "./visibility.js";
import { buildWheel } from "./wheel.js";

const buildButton = (block: Block, context: BlockContext) => {
  const { data } = block;
  const theme = blockTheme(block, context.theme);
  const label = textOf(data.content) ?? textOf(fieldsOf(data.content).html);
  const node = element(
    "button",
    {
      class: textOf(data.classname) || "klaviyo-form-button",
      "data-action-id": block.action?.id,
      type: "button",
    },
    label
  );
  paintText(node, theme.textStyles);
  paintBorder(node, theme);
  paintShadow(node, theme.dropShadow);
  paint(node, {
    "--kl-button": theme.backgroundColor,
    "--kl-button-hover":
      theme.specifyHoverBackgroundColor === false
        ? theme.backgroundColor
        : theme.hoverBackgroundColor,
    "--kl-button-hover-text": theme.hoverTextColor,
    height: size(theme.height),
    padding: paddingOf(theme),
    width: theme.fullWidth === true ? "100%" : undefined,
  });
  node.addEventListener("click", () => context.act(block, node));
  return node;
};

const buildImage = (block: Block, context: BlockContext) => {
  const { data, styling } = block;
  const picture = fieldsOf(data.image);
  const corners = fieldsOf(styling.borderRadius);
  const { height, width } = picture.croppedAssetId
    ? { height: picture.croppingHeight, width: picture.croppingWidth }
    : picture;
  // Both sides reserve the place of the picture before it loads.
  const sides =
    isNumber(height) && isNumber(width) && height > 0 && width > 0
      ? { height, width }
      : {};
  const image = element("img", {
    ...sides,
    alt: textOf(data.altText) ?? "",
    class: "klaviyo-form-image",
    src: textOf(picture.url),
  });
  paint(image, {
    "border-radius": ["topLeft", "topRight", "bottomRight", "bottomLeft"]
      .map((corner) => size(corners[corner] ?? 0))
      .join(" "),
    "max-width": "100%",
    width: size(styling.width || 100),
  });
  paintShadow(image, styling.dropShadow);
  const node = element("div", { class: textOf(data.classname) });
  paint(node, { width: "100%" });
  if (block.action) {
    const link = element(
      "button",
      {
        "aria-label": textOf(data.altText) || "Open link",
        class: "plain",
        "data-action-id": block.action.id,
        type: "button",
      },
      image
    );
    link.addEventListener("click", () => context.act(block, link));
    node.append(link);
  } else {
    node.append(image);
  }
  return node;
};

const buildCoupon = (block: Block, context: BlockContext) => {
  const { data } = block;
  const theme = blockTheme(block, context.theme);
  const coupon = fieldsOf(data.couponData);
  const code = element("span", {});
  const node = element(
    "button",
    {
      "aria-label": "Copy coupon code",
      class: `coupon ${textOf(data.classname) || "klaviyo-coupon"}`,
      type: "button",
    },
    code,
    element("span", { "aria-hidden": "true", class: "copy" })
  );
  const status = element("span", { class: "klaviyo-sr-only", role: "status" });
  const show = (text: string | undefined) => {
    code.textContent = text ?? "";
    if (text) {
      node.setAttribute("aria-label", `Copy coupon code ${text}`);
    }
  };
  const load = async () => {
    show((await context.coupon()) || textOf(coupon.fallback));
  };
  if (data.couponType === "unique") {
    void load();
  } else {
    show(textOf(coupon.text));
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      status.textContent = textOf(data.successMessage) || "Copied";
    } catch {
      // The code stays on the screen, so the visitor can still select it.
    }
  };
  node.addEventListener("click", () => {
    void copy();
  });
  paintText(node, theme.textStyles);
  paintBorder(node, theme);
  paint(node, { background: theme.backgroundColor, padding: paddingOf(theme) });
  return element("div", { class: "klaviyo-coupon-box" }, node, status);
};

const buildText = (block: Block, context: BlockContext) => {
  const isDisclosure = block.type === "SMS_DISCLOSURE";
  const hook = isDisclosure ? "klaviyo-disclosure" : "klaviyo-form-richtext";
  const node = element("div", {
    class: `rich ${textOf(block.data.classname) || hook}`,
    id: `rich-text-${block.id}`,
  });
  paintRich(node, context.theme);
  paintText(node, block.styling.textStyles);
  const { content } = block.data;
  const html = textOf(content) ?? textOf(fieldsOf(content).html) ?? "";
  node.append(renderRich(context.personalize(html), context.theme));
  return node;
};

const buildHtml = (block: Block, { renderHtml }: BlockContext) => {
  const { content, customHtml, html } = block.data;
  const source = [html, customHtml, content, fieldsOf(content).html].find(
    (value) => isText(value)
  );
  if (!renderHtml || !source) {
    return;
  }
  const node = element("div", { class: "klaviyo-form-custom-html" });
  renderHtml(node, source);
  return node;
};

const buildQuestion = (block: Block, context: BlockContext) => {
  const theme = blockTheme(block, context.theme);
  const field =
    block.type === "MARKETING_TRACKING_CONSENT_CHECKBOX"
      ? buildTrackingConsent(block, theme, context.theme)
      : buildField(block, theme, context.known);
  if (field) {
    context.fields.push(field);
  }
  return field?.node;
};

type Build = (block: Block, context: BlockContext) => HTMLElement | undefined;
const builders = {
  BUTTON: buildButton,
  COUNTDOWN_TIMER: (block, { signal, theme }) =>
    buildCountdown(block, blockTheme(block, theme), signal),
  COUPON: buildCoupon,
  CUSTOM_HTML: buildHtml,
  ENGAGEMENT_COUNTER: buildCounter,
  IMAGE: buildImage,
  MARKETING_TRACKING_CONSENT_CHECKBOX: buildQuestion,
  REVIEWS: buildReview,
  SCRATCH_CARD: buildScratchCard,
  SMS_DISCLOSURE: buildText,
  SPIN_TO_WIN: buildWheel,
  TEXT: buildText,
} satisfies Record<string, Build>;
const hasBuilder = (type: string): type is keyof typeof builders =>
  type in builders;

/** Whether this package can draw a block. */
export const isKnownBlock = (block: Block) =>
  isField(block) || hasBuilder(block.type);

const buildContent = (block: Block, context: BlockContext) => {
  if (isField(block)) {
    return buildQuestion(block, context);
  }
  const build: Build | undefined = hasBuilder(block.type)
    ? builders[block.type]
    : undefined;
  return build?.(block, context);
};

const margins = new Map<Value, string>([
  ["left", "0 auto 0 0"],
  ["right", "0 0 0 auto"],
]);

/** Draw a block with its spacing. A type without a local version gives nothing. */
const buildBlock = (block: Block, context: BlockContext) => {
  const content = isVisible(block, context.place)
    ? buildContent(block, context)
    : undefined;
  if (!content) {
    return;
  }
  const node = element("div", { class: "block" }, content);
  const padding = merge(
    { bottom: 10, left: 6, right: 6, top: 10 },
    block.styling.padding
  );
  const isNarrow = block.styling.fullWidth === false && block.type !== "IMAGE";
  paint(node, {
    background: block.styling.blockBackgroundColor,
    flex: isNarrow ? "0 1 auto" : undefined,
    margin: isNarrow
      ? (margins.get(block.styling.alignment) ?? "0 auto")
      : undefined,
    padding: box(padding),
  });
  return node;
};

/** Draw the blocks that stand beside each other. */
export const buildRow = (blocks: readonly Block[], context: BlockContext) => {
  const nodes = blocks
    .map((block) => buildBlock(block, context))
    .filter(isPresent);
  return nodes.length > 0
    ? element("div", { class: "line" }, ...nodes)
    : undefined;
};
