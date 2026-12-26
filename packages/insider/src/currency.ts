import type { MiscSettings } from "./settings.js";

const codes = new Map([
  ["TL", "TRY"],
  ["₺", "TRY"],
  ["€", "EUR"],
  ["EURO", "EUR"],
  ["EU", "EUR"],
  ["$", "USD"],
  ["DÓLAR", "USD"],
  ["US", "USD"],
  ["₽", "RUB"],
  ["руб", "RUB"],
  ["НАТИРАТЬ", "RUB"],
  ["£", "GBP"],
  ["ZŁ", "PLN"],
  ["¥", "JPY"],
  ["ЕУР", "RSD"],
]);
export const currencyCode = (name: string) => codes.get(name.trim()) ?? name;

const separators = new Map([
  ["comma", ","],
  ["dot", "."],
  ["no-decimal", ""],
  ["space", " "],
]);
const rounded = (price: number) => Math.round(price * 1000) / 1000;

/** Convert and format prices with the rates and formats of the account. */
export const createCurrencies = (
  settings: Required<
    Pick<
      MiscSettings,
      "currencyRates" | "preferredCurrency" | "priceDecimalSettings"
    >
  >
) => {
  const rates = settings.currencyRates;
  return {
    /** Convert a price. Without a rate, the price stays the same. */
    convert(price: number, source: string, target: string) {
      if (price < 0) {
        return 0;
      }
      const from = currencyCode(source);
      const to = currencyCode(target);
      if (!source || !target || source === target) {
        return price;
      }
      const direct = rates[from]?.[to];
      const inverse = rates[to]?.[from];
      if (direct) {
        return rounded(direct * price);
      }
      return inverse ? rounded((1 / inverse) * price) : price;
    },
    format(price: number, currency: string) {
      const rule = settings.priceDecimalSettings.find(
        (entry) => entry.currency === currency
      );
      if (!price || !rule) {
        return String(price);
      }
      const [whole = "", decimals] = String(price).split(".");
      const grouped = whole.replaceAll(
        /\B(?=(?:\d{3})+$)/gu,
        separators.get(rule.thousandSeparator) ?? ""
      );
      return decimals
        ? `${grouped}${separators.get(rule.decimalSeparator) ?? ""}${decimals}`
        : grouped;
    },
    /** Whether the account can convert this currency. */
    isKnown: (currency: string) =>
      currency === settings.preferredCurrency ||
      currency in (rates[settings.preferredCurrency] ?? {}),
    preferred: settings.preferredCurrency,
  };
};
export type Currencies = ReturnType<typeof createCurrencies>;
