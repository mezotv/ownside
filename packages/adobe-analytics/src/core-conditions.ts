import {
  criterionOf,
  expressionOf,
  matches,
  matchesAny,
} from "./core-match.js";
import { coreStorage } from "./core-visits.js";
import type { Visits } from "./core-visits.js";
import {
  amountOf,
  isAmount,
  isList,
  isWord,
  itemList,
  itemsOf,
  memberAt,
  numberIn,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { AdobeHost } from "./page.js";
import { readSatelliteCookie } from "./satellite-cookie.js";
import { parseQuery } from "./satellite-query.js";
import type { ModuleRun, Outcome, RuleEvent } from "./satellite-types.js";

type Names = readonly (readonly [string, RegExp])[];
const browsers: Names = [
  ["Edge", /Edge/u],
  ["Mobile Safari", /Mobile(?:\/[\dA-z]+)? Safari/u],
  ["Chrome", /Chrome/u],
  ["Firefox", /Firefox/u],
  ["IE", /MSIE|Trident/u],
  ["Safari", /Safari/u],
];
const systems: Names = [
  ["iOS", /iPhone|iPad|iPod/u],
  ["Android", /Android [\d.]+;/u],
  ["Linux", / Linux /u],
  ["Unix", /FreeBSD|OpenBSD|CrOS/u],
  ["Windows", /[( ]Windows /u],
  ["MacOS", /Macintosh;/u],
];
const devices: Names = [
  ["iPhone", /iPhone/u],
  ["iPad", /iPad/u],
  ["iPod", /iPod/u],
  ["Nokia", /SymbOS|Maemo/u],
  ["Windows Phone", /IEMobile/u],
  ["Blackberry", /BlackBerry/u],
  ["Android", /Android [\d.]+;/u],
  ["Desktop", /.*/u],
];
const recognize = (names: Names) =>
  names.find(([, pattern]) => pattern.test(navigator.userAgent))?.[0] ??
  "Unknown";

const compareNumbers = (actual: number, operator: Item, wanted: Item) => {
  if (operator === "=") {
    return actual === wanted;
  }
  const amount = Number(wanted);
  return operator === ">"
    ? actual > amount
    : operator === "<" && actual < amount;
};

const textLike = (value: Item) => (isAmount(value) ? String(value) : value);
type Compare<Operand> = (
  left: Operand,
  right: Operand,
  ignoreCase: boolean
) => boolean;
const texts =
  (compare: Compare<string>): Compare<Item> =>
  (left, right, ignoreCase) => {
    const first = textLike(left);
    const second = textLike(right);
    return (
      isWord(first) && isWord(second) && compare(first, second, ignoreCase)
    );
  };
const folded = (compare: (left: string, right: string) => boolean) =>
  texts((left, right, ignoreCase) =>
    ignoreCase
      ? compare(left.toLowerCase(), right.toLowerCase())
      : compare(left, right)
  );
const numbers =
  (compare: (left: number, right: number) => boolean): Compare<Item> =>
  (left, right) => {
    const first = amountOf(left);
    const second = amountOf(right);
    return isAmount(first) && isAmount(second) && compare(first, second);
  };
const equals: Compare<Item> = (left, right, ignoreCase) => {
  const [first, second] = [left, right].map((value) =>
    ignoreCase && isWord(value) ? value.toLowerCase() : value
  );
  // oxlint-disable-next-line eqeqeq -- Rules compare "1" and 1 as equal.
  return first == second;
};
const contains = folded((left, right) => left.includes(right));
const startsWith = folded((left, right) => left.startsWith(right));
const endsWith = folded((left, right) => left.endsWith(right));
const matchesRegex = texts((left, right, ignoreCase) =>
  expressionOf(right, ignoreCase ? "i" : "").test(left)
);
const opposite =
  (compare: Compare<Item>): Compare<Item> =>
  (...operands) =>
    !compare(...operands);
const comparisons = new Map<Item, Compare<Item>>([
  ["contains", contains],
  ["doesNotContain", opposite(contains)],
  ["doesNotEndWith", opposite(endsWith)],
  ["doesNotEqual", opposite(equals)],
  ["doesNotMatchRegex", opposite(matchesRegex)],
  ["doesNotStartWith", opposite(startsWith)],
  ["endsWith", endsWith],
  ["equals", equals],
  ["greaterThan", numbers((left, right) => left > right)],
  ["greaterThanOrEqual", numbers((left, right) => left >= right)],
  ["isFalse", (left) => left === false],
  ["isFalsy", (left) => !left],
  ["isTrue", (left) => left === true],
  ["isTruthy", Boolean],
  ["lessThan", numbers((left, right) => left < right)],
  ["lessThanOrEqual", numbers((left, right) => left <= right)],
  ["matchesRegex", matchesRegex],
  ["startsWith", startsWith],
]);
/** Compare two values, for conditions and conditional data elements. */
export const compareValues = ({
  comparison,
  leftOperand,
  rightOperand,
}: Items) => {
  const { caseInsensitive, operator } = itemsOf(comparison);
  const compare = comparisons.get(operator);
  if (!compare) {
    throw new Error(`${String(operator)} is not a comparison.`);
  }
  return compare(leftOperand, rightOperand, Boolean(caseInsensitive));
};

const periods = new Map<Item, number>([
  ["day", 864e5],
  ["hour", 36e5],
  ["minute", 6e4],
  ["month", 2_678_400_000],
  ["second", 1000],
  ["week", 6048e5],
]);

export interface ConditionParts {
  host: AdobeHost;
  visits: () => Visits;
  warn: (message: string) => void;
}
type SettingsRun = (settings: Items, event: RuleEvent) => Outcome;

/** Older settings hold one value, newer ones a list. */
const several = (
  actual: Item,
  list: Item,
  { expression, value }: { expression: Item; value: Item },
  flag?: string
) =>
  isList(list)
    ? matchesAny(actual, list, flag)
    : matches(actual, criterionOf({ value, valueIsRegex: expression }));

const size = (width: number, height: number, settings: Items) =>
  compareNumbers(width, settings.widthOperator, settings.width) &&
  compareNumbers(height, settings.heightOperator, settings.height);

export const createConditions = ({ host, visits, warn }: ConditionParts) => {
  const frequency = coreStorage(host, "localStorage", "maxFrequency", warn);
  const samples = coreStorage(host, "localStorage", "sampling", warn);
  const { location } = host;

  const withinFrequency = ({ count, unit }: Items, event: RuleEvent) => {
    const key = `${event.$rule?.id}.${String(unit)}`;
    const last = Number(frequency.get(key) || 0);
    const amount = Number(count);
    const accept = (value: number | string) => {
      frequency.set(key, value);
      return true;
    };
    if (unit === "visitor") {
      return !frequency.get(key) && accept("true");
    }
    if (unit === "pageView" || unit === "session") {
      const current =
        unit === "session" ? visits().sessions() : visits().lifetimeViews();
      return current - last >= amount && accept(current);
    }
    const period = periods.get(unit);
    const now = Date.now();
    return Boolean(period && last <= now - amount * period && accept(now));
  };
  const sampled = ({ persistCohort, rate }: Items, event: RuleEvent) => {
    const included = Math.random() < Number(rate);
    if (!persistCohort) {
      return included;
    }
    const key = `cohorts.${event.$rule?.id}.${String(rate)}`;
    const known = samples.get(key);
    if (known === "true" || known === "false") {
      return known === "true";
    }
    samples.set(key, included);
    return included;
  };

  return {
    browser: ({ browsers: wanted }) =>
      itemList(wanted).includes(recognize(browsers)),
    cookie: ({ cookieValues, name, value, valueIsRegex }) => {
      const stored = readSatelliteCookie(wordOf(name));
      return Boolean(
        stored &&
        several(stored, cookieValues, { expression: valueIsRegex, value })
      );
    },
    customCode({ source }, event) {
      // SAFETY: A condition's code takes the event and its target.
      const run = source as ModuleRun;
      // SAFETY: The target is whatever the event holds.
      return run.call(event.element, event, event.target as RuleEvent);
    },
    dateRange: ({ end, start }) => {
      const now = Date.now();
      return !(
        (start && now < new Date(String(start)).getTime()) ||
        (end && now > new Date(String(end)).getTime())
      );
    },
    deviceType: ({ deviceTypes }) =>
      itemList(deviceTypes).includes(recognize(devices)),
    domain: ({ domains }) =>
      itemList(domains).some((domain) =>
        `.${location.hostname}`
          .toLowerCase()
          .endsWith(`.${wordOf(domain).toLowerCase()}`)
      ),
    hash: ({ hashes }) => matchesAny(location.hash, hashes),
    landingPage: ({ landingPages, page, pageIsRegex }) => {
      const stored = visits().landingPage();
      const old = { expression: pageIsRegex, value: page };
      return Boolean(
        stored && several(stored, landingPages, old, "pageIsRegex")
      );
    },
    maxFrequency: withinFrequency,
    newReturningVisitor: ({ isNewVisitor }) =>
      visits().isNew() === Boolean(isNewVisitor),
    operatingSystem: ({ operatingSystems }) =>
      itemList(operatingSystems).includes(recognize(systems)),
    pageViews: ({ count, duration, operator }) =>
      compareNumbers(
        duration === "lifetime"
          ? visits().lifetimeViews()
          : visits().sessionViews(),
        operator,
        count
      ),
    path: ({ paths }) => matchesAny(location.pathname, paths),
    pathAndQuerystring: ({ paths }) =>
      matchesAny(location.pathname + location.search, paths),
    protocol: ({ protocol }) =>
      location.protocol === wordOf(protocol).toLowerCase(),
    queryStringParameter: ({ name, queryParams, value, valueIsRegex }) => {
      const query = parseQuery(location.search);
      const key = wordOf(name);
      return (
        Object.hasOwn(query, key) &&
        several(query[key], queryParams, { expression: valueIsRegex, value })
      );
    },
    sampling: sampled,
    screenResolution: (settings) =>
      size(host.screen.width, host.screen.height, settings),
    sessions: ({ count, operator }) =>
      compareNumbers(visits().sessions(), operator, count),
    subdomain: ({ subdomains }) => matchesAny(location.hostname, subdomains),
    timeOnSite: ({ minutes, operator }) =>
      compareNumbers(visits().minutes(), operator, numberIn(minutes)),
    trafficSource: ({ source, sourceIsRegex, trafficSources }) => {
      const stored = visits().source();
      const old = { expression: sourceIsRegex, value: source };
      return Boolean(
        stored && several(stored, trafficSources, old, "sourceIsRegex")
      );
    },
    valueComparison: compareValues,
    variable: ({ name, value, valueIsRegex, variableValues }) =>
      several(memberAt(host, wordOf(name)), variableValues, {
        expression: valueIsRegex,
        value,
      }),
    windowSize: (settings) => {
      const { clientHeight, clientWidth } = document.documentElement;
      return size(clientWidth, clientHeight, settings);
    },
  } satisfies Record<string, SettingsRun>;
};
