import type { Scalar } from "../types.js";
import { decode } from "../url.js";

/** A rule from Matomo that decides on which pages an experiment runs. */
export interface Target {
  attribute?: "path" | "url" | "urlparam";
  inverted?: boolean | string;
  type?:
    | "any"
    | "contains"
    | "equals_exactly"
    | "equals_simple"
    | "exists"
    | "regexp"
    | "starts_with";
  value?: Scalar;
  value2?: Scalar;
}
type DateInput = Date | number | string | null | undefined;

/** Read a parameter. Matomo ignores the case of names and values here. */
export const parameterOf = (text: string, name: string) => {
  const literal = name
    .toLowerCase()
    .replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  const found = new RegExp(
    `[?&]${literal}(?:=(?<value>[^&#]*)|&|#|$)`,
    "u"
  ).exec(text.toLowerCase());
  return found && decode((found.groups?.value ?? "").replaceAll("+", " "));
};

const withoutWww = (url: string) => {
  const mark = url.indexOf("://");
  const address = mark !== -1 && mark < 9 ? url.slice(mark) : url;
  return address.replace("://www.", "://");
};
/** A page address, with or without its scheme, "www." and slashes around it. */
const equalsSimply = (actual: string, expected: string) => {
  const [address = ""] = actual.split(/[?#]/u);
  const page = withoutWww(address);
  const wanted = withoutWww(expected);
  return (
    actual === expected ||
    (page !== "" &&
      [wanted, `/${wanted}`, `${wanted}/`, `/${wanted}/`].includes(page)) ||
    (page !== "" && `${page}/` === wanted)
  );
};
/** The start page of a site is the same with and without a slash. */
const isStartPage = (url: string) => /^[^/]+:\/\/[^/]*\/$/u.test(url);
const equalsExactly = (actual: string, expected: string) =>
  actual === expected ||
  (isStartPage(actual) && actual === `${expected}/`) ||
  (isStartPage(expected) && expected === `${actual}/`);

const compare = (
  type: NonNullable<Target["type"]>,
  actual: string | null,
  expected: string
) => {
  switch (type) {
    case "any": {
      return true;
    }
    case "exists": {
      return actual !== null;
    }
    case "regexp": {
      // The visitor's browser reads the pattern of the account, without flags.
      // oxlint-disable-next-line require-unicode-regexp -- Older patterns are invalid in Unicode mode.
      return new RegExp(expected).test(String(actual));
    }
    default: {
      break;
    }
  }
  const wanted = expected.toLowerCase();
  if (!actual) {
    return false;
  }
  switch (type) {
    case "contains": {
      return actual.includes(wanted);
    }
    case "starts_with": {
      return actual.startsWith(wanted);
    }
    case "equals_exactly": {
      return equalsExactly(actual, wanted);
    }
    case "equals_simple": {
      return equalsSimply(actual, wanted);
    }
    default: {
      throw new TypeError("Invalid target type given");
    }
  }
};

const isInverted = ({ inverted }: Target) =>
  Boolean(inverted) && inverted !== "0";

export const matchesTarget = (
  target: Target,
  location: Pick<Location, "href" | "pathname" | "search">
) => {
  const { attribute, type, value, value2 } = target;
  if (!attribute || !type) {
    return true;
  }
  const actual = {
    path: () => decode(location.pathname).toLowerCase(),
    url: () => decode(location.href).toLowerCase(),
    urlparam: () => parameterOf(location.search, String(value)),
  }[attribute];
  if (!actual) {
    throw new TypeError("Invalid target attribute");
  }
  const expected = String(attribute === "urlparam" ? value2 : value);
  return compare(type, actual(), expected) !== isInverted(target);
};

/** Excluded targets win. Without included targets, every other page counts. */
export const matchesTargets = (
  included: readonly Target[] | null | undefined,
  excluded: readonly Target[] | null | undefined,
  location: Location
) =>
  !excluded?.some((target) => matchesTarget(target, location)) &&
  (!included?.length ||
    included.some((target) => matchesTarget(target, location)));

/** Matomo's dates are in UTC, so the visitor's time zone must not count. */
const utcTime = (date: Date) =>
  date.getTime() + date.getTimezoneOffset() * 60_000;
const boundary = (value: DateInput, name: string) => {
  if (!value) {
    return;
  }
  const time = utcTime(new Date(value));
  if (Number.isNaN(time)) {
    throw new RangeError(`Invalid ${name} given`);
  }
  return time;
};
export const matchesDate = (now: Date, start: DateInput, end: DateInput) => {
  const time = utcTime(now);
  const first = boundary(start, "startDateTime") ?? -Infinity;
  const last = boundary(end, "endDateTime") ?? Infinity;
  return time >= first && time <= last;
};
