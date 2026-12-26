import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Batch } from "./batch.js";
import { average } from "./format.js";
import { buildStars } from "./icons.js";
import type { Look } from "./look.js";
import { division } from "./parts.js";

interface BadgeContext {
  batch: Batch;
  /** The ID of the list on the same page. The badge links to it. */
  listId: string | undefined;
  look: Look;
}

/** The rating of a product next to its name. */
export const buildBadge = (
  { batch, listId, look }: BadgeContext,
  product: Fields
) => {
  const reviews = product.review_count ?? 0;
  const rating = average(product.star_rating);
  const words = look.count(reviews);
  const attributes = {
    "aria-label": look.say("ariaLabelAverageStarsBadge", {
      average: String(rating),
      countLabel: words,
    }),
    class: "kl_reviews__star_rating_widget",
  };
  const children = [
    buildStars(look, rating),
    element("span", {}, " "),
    division("star_rating_widget__label", words),
  ];
  const node = listId
    ? element("a", { ...attributes, href: `#${listId}` }, ...children)
    : element("div", { ...attributes, role: "img" }, ...children);
  if (listId) {
    node.addEventListener("click", (event) => {
      // The badge can sit inside a link to the product.
      event.stopPropagation();
      document.querySelector(`#${listId}`)?.setAttribute("tabindex", "-1");
    });
  }
  const read = (): Fields => ({
    average_rating: product.star_rating ?? 0,
    product_id: product.id,
    review_count: reviews,
  });
  batch.impression(node, "impression.starsWidget", read);
  batch.click(node, "click.starsWidget", read);
  batch.view("pageview.starsWidget", read());
  return node;
};
