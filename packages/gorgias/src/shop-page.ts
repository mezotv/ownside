import { isPresent, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

interface Details {
  pageType?: string;
  customerId?: number;
  resourceId?: number;
  resourceType?: string;
}
interface Product {
  handle?: string;
  id?: number;
  variants?: { id: number; name?: string }[];
}
type ShopWindow = Window & {
  _st?: { cid?: number };
  Shopify?: {
    country?: Value;
    currency?: { active?: string; rate?: string };
    locale?: string;
    routes?: { root?: string };
    shop?: string;
    theme?: object;
  };
  ShopifyAnalytics?: {
    lib?: { user?: () => { traits?: () => { uniqToken?: string } } };
    meta?: { page?: Details };
  };
  meta?: { page?: Details; product?: Product };
};
/** Kinds of pages that can suggest questions. */
export type PageType = "collection" | "home" | "product";
type PageKind = PageType | "cart" | "page" | "searchresults";

const visitorOf = (page: ShopWindow) => {
  try {
    return page.ShopifyAnalytics?.lib?.user?.().traits?.().uniqToken;
  } catch {
    // Another script owns this object, and it may not be ready.
  }
};

/** The name of a product in the address of its page. */
export const currentHandle = () =>
  /\/products\/(?<handle>[^/?#]+)/u
    .exec(window.location.pathname)
    ?.groups?.handle?.toLowerCase();

const regionIn = (code: string | undefined) => {
  const region = code?.split("-").at(-1);
  return region?.length === 2 ? region.toUpperCase() : undefined;
};
/** The country of the store that the visitor sees. */
const countryOf = ({ Shopify }: ShopWindow) => {
  const country = textOf(Shopify?.country);
  const { locale = "", routes } = Shopify ?? {};
  return (
    (country?.length === 2 ? country.toUpperCase() : undefined) ??
    (locale.includes("-") ? regionIn(locale) : undefined) ??
    regionIn(routes?.root?.replaceAll("/", ""))
  );
};

/** The product of this page, with the variant that its address names. */
const productOf = ({ meta }: ShopWindow) => {
  const variants = meta?.product?.variants ?? [];
  const variant =
    variants.find(({ id }) => window.location.href.includes(`variant=${id}`)) ??
    variants[0];
  return variant && meta?.product?.id
    ? {
        handle: meta.product.handle?.toLowerCase(),
        id: meta.product.id,
        title: variant.name,
        variantId: variant.id,
      }
    : undefined;
};

/** The parts of a Shopify storefront that the chat reads. */
export const shopPage = () => {
  // SAFETY: Every member is optional, so a page without them has the same type.
  const page = window as ShopWindow;
  return {
    country: countryOf(page),
    currency: page.Shopify?.currency,
    /** The signed-in customer, as the theme or the analytics of the store name them. */
    customerId:
      page.ShopifyAnalytics?.meta?.page?.customerId ??
      page.meta?.page?.customerId ??
      page._st?.cid,
    domain: page.Shopify?.shop ?? "",
    /** The page has the cart and product addresses of a Shopify store. */
    hasCart: page.Shopify?.routes !== undefined,
    /** Shopify data on a page that Shopify did not render. */
    isHeadless: page.Shopify !== undefined && !page.Shopify.routes,
    /** A Shopify theme rendered this page. */
    isThemed: Boolean(page.Shopify?.theme),
    product: productOf(page),
    resourceId: page.meta?.page?.resourceId,
    visitor: visitorOf(page),
  };
};

export const canonicalPath = () => {
  const link = document.querySelector<HTMLLinkElement>("link[rel=canonical]");
  try {
    return new URL(link?.href ?? window.location.href).pathname;
  } catch {
    return window.location.pathname;
  }
};

const kinds = new Map<string, PageKind>([
  ["cart", "cart"],
  ["collection", "collection"],
  ["frontpage", "home"],
  ["home", "home"],
  ["index", "home"],
  ["page", "page"],
  ["product", "product"],
  ["search", "searchresults"],
  ["searchresults", "searchresults"],
]);
const kindOfPath = (): PageKind | undefined => {
  // SAFETY: Every member is optional, so a page without them has the same type.
  const page = window as ShopWindow;
  const root = (page.Shopify?.routes?.root ?? "/").replace(/\/+$/u, "");
  const { pathname } = window.location;
  const isInRoot = pathname === root || pathname.startsWith(`${root}/`);
  const path = (isInRoot ? pathname.slice(root.length) : pathname).replace(
    /\/+$/u,
    ""
  );
  if (path.includes("/products/")) {
    return "product";
  }
  if (/^\/collections\/[^/]+/u.test(path)) {
    return "collection";
  }
  if (/^\/pages\/[^/]+/u.test(path)) {
    return "page";
  }
  if (path === "/search") {
    return "searchresults";
  }
  if (path === "/cart") {
    return "cart";
  }
  return path === "" ? "home" : undefined;
};
/** Recognize the page from the store's own data, its address, then its preview tags. */
export const pageKind = (): PageKind | undefined => {
  // SAFETY: Every member is optional, so a page without them has the same type.
  const { meta, ShopifyAnalytics } = window as ShopWindow;
  const analytics = ShopifyAnalytics?.meta?.page;
  const named = [
    analytics?.pageType,
    analytics?.resourceType,
    meta?.page?.pageType,
    meta?.page?.resourceType,
  ]
    .map((name) => kinds.get(name?.toLowerCase().trim() ?? ""))
    .find(isPresent);
  const preview = document
    .querySelector('meta[property="og:type"]')
    ?.getAttribute("content");
  return (
    named ??
    kindOfPath() ??
    (preview?.toLowerCase() === "product" ? "product" : undefined)
  );
};
/** The page, when it is of a kind that can suggest questions. */
export const pageContext = (): PageType | undefined => {
  const kind = pageKind();
  return kind === "product" || kind === "collection" || kind === "home"
    ? kind
    : undefined;
};
