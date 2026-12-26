import type { Fields, Value } from "@ownside/core/values";
import { isNumber, isText } from "@ownside/core/values";

/** Put values into a text such as "{count} reviews". Unknown names become empty. */
export const fill = (template: string, values: Fields) =>
  template.replaceAll(/\{\s*(?<name>\w+?)\s*\}/gu, (_match, name: string) =>
    String(values[name] || "")
  );

const minute = 60;
const hour = 60 * minute;
const day = 24 * hour;
const steps = [
  { seconds: 365 * day, unit: "year" },
  { seconds: 30 * day, unit: "month" },
  { seconds: day, unit: "day" },
  { seconds: hour, unit: "hour" },
  { seconds: minute, unit: "minute" },
  { seconds: 1, unit: "second" },
] as const;

/** Some accounts write "en_US". The browser throws for names it does not know. */
const localeOf = (name: string | undefined) => {
  const locale = name?.replaceAll("_", "-");
  try {
    return locale ? Intl.getCanonicalLocales(locale) : undefined;
  } catch {
    // The language of the browser is the next best.
  }
};

/** How long ago something happened, in the largest unit that passed more than once. */
export const ageOf = (time: Value, locale?: string) => {
  const then =
    isText(time) || isNumber(time) ? new Date(time).getTime() : Number.NaN;
  const passed = Math.floor((Date.now() - then) / 1000);
  const step = steps.find(({ seconds }) => passed / seconds > 1);
  return step
    ? new Intl.RelativeTimeFormat(localeOf(locale), { style: "long" }).format(
        -Math.floor(passed / step.seconds),
        step.unit
      )
    : "";
};

export const plainNumber = (value: number, locale?: string) =>
  new Intl.NumberFormat(localeOf(locale)).format(value);

/** Klaviyo shows an average with one decimal, and none for a whole number. */
export const average = (value: Value) =>
  Number((isNumber(value) ? value : 0).toFixed(1));
