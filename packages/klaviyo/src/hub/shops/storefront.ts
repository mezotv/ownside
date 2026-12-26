import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { pageMarket } from "../../personal/market.js";
import { readReply } from "../../replies.js";
import { readShop } from "../page.js";

/** Languages that Shopify translates by region too. */
const regional = new Set(["PT_BR", "PT_PT", "ZH_CN", "ZH_TW"]);
const bundles = new Set(["bundle", "kit"]);
const mostVariants = 50;

/** Bundles and kits have choices that only their own page offers. */
export const needsProductPage = (type: Value, hasParts = false) =>
  hasParts || bundles.has((textOf(type) ?? "").trim().toLowerCase());

export const shortId = (value: Value) => idOf(value).split("/").at(-1) ?? "";
export const nodesOf = (value: Value) =>
  listOf(fieldsOf(value).edges).map((edge) => fieldsOf(fieldsOf(edge).node));

/** Ask for the texts and prices of the visitor's market. */
export const marketOf = () => {
  const { country: usual, locale = "" } = readShop();
  const country = pageMarket().country ?? usual;
  const parts = locale.trim().toUpperCase().split(/[-_]/u).filter(Boolean);
  const [language = ""] = parts;
  const long = `${language}_${parts.at(-1) ?? ""}`;
  const terms = [
    regional.has(long) ? `language: ${long}` : "",
    !regional.has(long) && /^[A-Z]{2,3}$/u.test(language)
      ? `language: ${language}`
      : "",
    country && /^[A-Z]{2}$/iu.test(country)
      ? `country: ${country.toUpperCase()}`
      : "",
  ].filter(Boolean);
  return terms.length > 0 ? ` @inContext(${terms.join(", ")})` : "";
};

/** The key of a store's public API. */
export interface StorefrontAccess {
  domain: string | undefined;
  token: string;
  version: string;
}

/** Shopify answered with problems instead of data. */
export class StorefrontError extends Error {
  override readonly name = "StorefrontError";
  private readonly problems: Fields[];

  constructor(status: number, problems: Fields[]) {
    super(textOf(problems[0]?.message) ?? `Shopify answered with ${status}`);
    this.problems = problems;
  }

  /** Whether everything would work without this field. */
  isOnlyAbout(field: string) {
    return (
      this.problems.length > 0 &&
      this.problems.every(({ path }) => listOf(path).includes(field))
    );
  }
}

/** Ask the public API of a Shopify store. Without a signal the request outlives the page. */
export const askStorefront = async (
  signal: AbortSignal | undefined,
  { domain, token, version }: StorefrontAccess,
  query: string,
  variables: Fields
) => {
  if (!domain) {
    throw new Error("The store did not tell its domain");
  }
  const response = await fetch(
    `https://${domain}/api/${version}/graphql.json`,
    {
      body: JSON.stringify({ query, variables }),
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Storefront-Access-Token": token,
      },
      keepalive: !signal,
      method: "POST",
      signal: signal ?? null,
    }
  );
  const reply = parseFields(await readReply(response));
  const problems = listOf(reply?.errors).map(fieldsOf);
  if (!response.ok || !reply?.data || problems.length > 0) {
    throw new StorefrontError(response.status, problems);
  }
  return fieldsOf(reply.data);
};

const handleOf = (link: string) =>
  /\/products\/(?<handle>[^/?#]+)/u.exec(link)?.groups?.handle ??
  (/\/collections(?:\/|$)/iu.test(link)
    ? ""
    : (link.split("/").findLast(Boolean) ?? ""));

const productQuery = () => `query hubProduct($handle: String!)${marketOf()} {
  product(handle: $handle) {
    id
    title
    productType
    featuredImage { url }
    images(first: 1) { edges { node { url } } }
    options { name optionValues { name swatch { color image { ... on MediaImage { image { url } } } } } }
    variants(first: ${mostVariants}) {
      edges {
        node {
          id
          title
          availableForSale
          requiresComponents
          image { url }
          price { amount currencyCode }
          selectedOptions { name value }
        }
      }
    }
  }
}`;

export const readStorefrontProduct = async (
  signal: AbortSignal,
  access: StorefrontAccess,
  link: string
): Promise<Fields | undefined> => {
  const handle = handleOf(link);
  if (!handle) {
    return;
  }
  const reply = await askStorefront(signal, access, productQuery(), { handle });
  const product = fieldsOf(reply.product);
  if (!product.id) {
    return;
  }
  const variants = nodesOf(product.variants);
  return {
    id: shortId(product.id),
    imageUrl:
      textOf(fieldsOf(product.featuredImage).url) ??
      textOf(nodesOf(product.images)[0]?.url),
    link,
    name: product.title,
    options: listOf(product.options)
      .map(fieldsOf)
      .map(({ name, optionValues }) => ({
        name,
        values: listOf(optionValues)
          .map(fieldsOf)
          .map((value) => {
            const swatch = fieldsOf(value.swatch);
            return {
              colorHex: swatch.color ?? null,
              name: value.name,
              swatchImageUrl:
                fieldsOf(fieldsOf(swatch.image).image).url ?? null,
            };
          }),
      })),
    requiresPdpSelection: needsProductPage(
      product.productType,
      variants.some(({ requiresComponents }) => requiresComponents === true)
    ),
    variants: variants.map((variant) => {
      const price = fieldsOf(variant.price);
      return {
        availableForSale: variant.availableForSale,
        color: null,
        currency:
          textOf(price.currencyCode) ??
          pageMarket().currency ??
          readShop().currency ??
          "USD",
        id: shortId(variant.id),
        imageUrl: fieldsOf(variant.image).url,
        price: Number(textOf(price.amount) ?? Number.NaN),
        selectedOptions: variant.selectedOptions,
        title: variant.title,
      };
    }),
  };
};
