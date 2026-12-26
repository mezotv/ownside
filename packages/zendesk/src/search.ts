const emptyMarks = [
  ".search-template__no-results",
  ".search__no-results",
  ".search-results__no-results",
  "[data-search-no-results]",
  "[data-search-heading-empty]",
  ".empty-search-results",
  ".no-results",
].join(",");

type ShopPage = Window & {
  ShopifyAnalytics?: {
    meta?: { page?: { pageType?: string }; products?: readonly object[] };
  };
};

/** The number in a text, or nothing when the text holds none. */
const countIn = (text: string | null | undefined) =>
  text?.trim() ? Math.trunc(Number(text)) : Number.NaN;
/** The first page of a search that looks for products. */
const asksProducts = (search: URLSearchParams) => {
  const kinds = search.get("type")?.trim().toLowerCase();
  const products = kinds?.split(",").map((kind) => kind.trim()) ?? [];
  return (
    !(countIn(search.get("page")) > 1) &&
    (!kinds || products.includes("product"))
  );
};
const showsNothing = () => {
  const total = countIn(
    document.querySelector<HTMLElement>("[data-total-results]")?.dataset
      .totalResults
  );
  return Number.isNaN(total)
    ? document.querySelector(emptyMarks) !== null
    : total === 0;
};

/** Return the search text when this page says that it found no product. */
export const emptySearch = () => {
  const page: ShopPage = window;
  const meta = page.ShopifyAnalytics?.meta;
  const declared = meta?.page?.pageType?.toLowerCase() === "searchresults";
  const { pathname, searchParams } = new URL(location.href);
  const query = searchParams.get("q");
  if (!(declared || pathname === "/search") || !query?.trim()) {
    return;
  }
  if (!asksProducts(searchParams)) {
    return;
  }
  if (declared && Array.isArray(meta?.products)) {
    return meta.products.length === 0 ? query : undefined;
  }
  return showsNothing() ? query : undefined;
};
