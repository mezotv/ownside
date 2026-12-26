import type { Fields } from "@ownside/core/values";
import { parseFields, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

const snippetId = "kl_reviews_rich_snippet";

/** The description that a Shopify theme already has for the same product. */
const findExisting = (product: Fields, path: string) => {
  const [slug] = path.split("/").filter(Boolean).slice(-1);
  const entries = [
    ...document.querySelectorAll('script[type="application/ld+json"]'),
  ].map((script) => parseFields(script.textContent));
  return entries.find((entry) => {
    const id = textOf(entry?.["@id"]);
    const isGroup =
      entry?.["@type"] === "ProductGroup" &&
      Boolean(product.external_id) &&
      entry.productGroupId === product.external_id;
    return isGroup || Boolean(slug && id?.includes(slug));
  });
};

/** Tell search engines the rating of the product. */
export const addSnippet = (
  signal: AbortSignal,
  product: Fields,
  isShopify: boolean
) => {
  if (document.querySelector(`#${snippetId}`)) {
    return;
  }
  const rating = {
    "@type": "AggregateRating",
    ratingValue: String(product.star_rating),
    reviewCount: product.review_count,
  };
  const address = location.origin + location.pathname;
  const existing = isShopify
    ? findExisting(product, location.pathname)
    : undefined;
  const about: [string, Fields[string]][] = [
    ["@context", "https://schema.org"],
    ["@type", existing ? existing["@type"] : "Product"],
    ["aggregateRating", rating],
    ["@id", existing ? existing["@id"] : address],
  ];
  if (!existing) {
    about.push(["name", product.name]);
  }
  const script = element("script", {
    id: snippetId,
    type: "application/ld+json",
  });
  script.textContent = JSON.stringify(Object.fromEntries(about), null, 4);
  document.head.append(script);
  signal.addEventListener("abort", () => script.remove(), { once: true });
};
