import type { Fields, Value } from "@ownside/core/values";
import { isFields, isText } from "@ownside/core/values";

/** Where the visitor shops, and in which money. */
export interface MarketContext {
  /** Two letters, such as "GB". */
  country?: string | undefined;
  /** Three letters, such as "GBP". */
  currency?: string | undefined;
}

let current: MarketContext = {};
/** The market of this page, for the parts that price products. */
export const pageMarket = () => current;
export const setPageMarket = (market: MarketContext) => {
  current = market;
};

const isCountry = (code: string) =>
  /^[A-Z]{2}$/u.test(code) &&
  new Intl.DisplayNames(["en"], { fallback: "none", type: "region" }).of(
    code
  ) !== undefined;
const isCurrency = (code: string) =>
  Intl.supportedValuesOf("currency").includes(code);

const read = (
  value: Value,
  name: string,
  isKnown: (code: string) => boolean
) => {
  if (value === undefined) {
    return;
  }
  const code = isText(value) ? value.trim().toUpperCase() : "";
  if (isKnown(code)) {
    return code;
  }
  console.warn(`setMarketContext ignored an unsupported ${name} code`);
};

/** Read the context that a page gives. Codes that nobody knows are left out. */
export const readMarket = (given: Value): MarketContext | undefined => {
  if (!isFields(given)) {
    console.warn("setMarketContext ignored a value that is not a record");
    return;
  }
  const { country, currency }: Fields = given;
  return {
    country: read(country, "country", isCountry),
    currency: read(currency, "currency", isCurrency),
  };
};
