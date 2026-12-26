import type { Fields } from "@ownside/core/values";

import { hostOf } from "./site.js";

const longestUrl = 2048;
const longestId = 64;

export interface PagePosition extends Fields {
  scrollY: number;
  scrollYMax: number;
}
export const pagePosition = (): PagePosition => {
  const { offsetHeight, scrollHeight } = document.documentElement;
  return {
    scrollY: window.scrollY,
    scrollYMax: Math.max(scrollHeight, offsetHeight) - window.innerHeight,
  };
};
export const pagePath = () => location.hostname + location.pathname;
export const productId = () =>
  hostOf(window).ShopifyAnalytics?.meta?.product?.id;
export const pageLanguage = () =>
  hostOf(window).Shopify?.locale || document.documentElement.lang || undefined;
/** The width up to which the feed uses its mobile layout and settings. */
export const mobileWidth = 672;
export const isNarrow = () => window.innerWidth <= mobileWidth;

/** The ID of the current page view, which the tab also remembers. */
export const pageviewName = "wisepops-pageview_id";
export const createPageview = () => {
  let current: string | undefined;
  return {
    id: () => current,
    renew() {
      current = String(Date.now());
      sessionStorage.setItem(pageviewName, current);
    },
  };
};
export type Pageview = ReturnType<typeof createPageview>;

/** Where a click happened, kept until the visitor is known. */
export interface ClickContext extends Fields {
  page: string;
  pageReferrer: string;
  pageviewId?: string;
  productId: number | string | null;
  scrollY: number;
  scrollYMax: number;
  url: string;
}
export const clickContext = (pageview: Pageview): ClickContext => {
  const id = pageview.id();
  return {
    ...pagePosition(),
    page: pagePath().slice(0, longestUrl),
    pageReferrer: encodeURI(document.referrer).slice(0, longestUrl),
    productId: productId() ?? null,
    url: encodeURI(location.href).slice(0, longestUrl),
    ...(id === undefined ? undefined : { pageviewId: id.slice(0, longestId) }),
  };
};
