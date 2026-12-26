import type { Fields } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { buildRow } from "./blocks.js";
import type { BlockContext } from "./context.js";
import type { Column, Form, View } from "./data.js";
import { box, paint, paintBorder, paintPicture, size } from "./theme.js";

const isSide = ({ rows, styling }: Column) =>
  rows.flat().length === 0 && isNumber(styling.sizeMultiplier);

/** The picture beside a step. Its share of the width comes from the account. */
const buildSide = ({ styling }: Column, theme: Fields) => {
  const picture = fieldsOf(styling.backgroundImage);
  const multiplier = Number(styling.sizeMultiplier);
  const share = multiplier / (multiplier + 1);
  const label = textOf(picture.altText);
  const node = element("div", {
    "aria-label": label,
    class: "side",
    role: label ? "img" : undefined,
  });
  paint(node, {
    "background-color": styling.backgroundColor,
    width: isNumber(theme.size) ? `${share * theme.size}px` : `${share * 100}%`,
  });
  paintPicture(node, picture);
  return node;
};

const buildColumn = (column: Column, context: BlockContext) => {
  const node = element("div", { class: "column" });
  paint(node, {
    "--kl-width": size(context.theme.size),
    "background-color": column.styling.backgroundColor,
  });
  paintPicture(node, column.styling.backgroundImage);
  for (const row of column.rows) {
    const content = buildRow(row, context);
    if (content) {
      node.append(content);
    }
  }
  return node;
};

/** Draw one step of a form. */
export const buildStep = (
  form: Form,
  view: View,
  number: string,
  context: BlockContext
) => {
  const { theme } = context;
  const node = element("form", {
    "aria-live": "polite",
    class: `klaviyo-form klaviyo-form-version-cid_${number}`,
    novalidate: true,
    tabindex: -1,
  });
  paintBorder(node, theme);
  paint(node, {
    "background-color": theme.backgroundColor,
    "min-height": size(theme.minimumHeight),
  });
  paintPicture(node, theme.backgroundImage);
  const columns = element("div", { class: "columns" });
  paint(columns, { padding: box(theme.padding) });
  const [first] = view.columns;
  for (const column of view.columns) {
    if (!isSide(column)) {
      columns.append(buildColumn(column, context));
    } else if (column === first) {
      node.prepend(buildSide(column, theme));
    }
  }
  node.append(
    columns,
    ...view.columns
      .filter((column) => column !== first && isSide(column))
      .map((column) => buildSide(column, theme))
  );
  if (!form.branding) {
    return { body: node, extras: [] };
  }
  const link = element(
    "a",
    {
      "aria-label": "Made with Klaviyo (opens in a new tab)",
      class: "branding",
      href: "https://klaviyo.com/features/forms-web-personalization?utm_medium=referral&utm_source=plgform",
      rel: "noopener noreferrer",
      target: "_blank",
    },
    "Made with Klaviyo"
  );
  return { body: node, extras: [link] };
};
