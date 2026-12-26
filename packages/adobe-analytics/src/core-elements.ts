import { compareValues } from "./core-conditions.js";
import { expressionOf } from "./core-match.js";
import type { Visits } from "./core-visits.js";
import {
  isAmount,
  isItems,
  isList,
  isProcedure,
  isWord,
  itemList,
  memberAt,
  memberOf,
  numberIn,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { isSecret } from "./page-safety.js";
import type { AdobeHost } from "./page.js";
import { readSatelliteCookie } from "./satellite-cookie.js";
import { parseQuery } from "./satellite-query.js";
import type { StorageArea } from "./satellite-storage.js";
import type { ModuleRun, Turbine } from "./satellite-types.js";

const merging = {
  copy(value: Item): Item {
    if (isList(value)) {
      return value.map((item) => merging.copy(item));
    }
    return isItems(value) ? merging.merge({}, value) : value;
  },
  /** Merge records into the first one. Lists are joined. */
  merge(target: Items, source: Items) {
    for (const [name, value] of Object.entries(source)) {
      const known = target[name];
      if (isList(known) && isList(value)) {
        target[name] = [...known, ...value.map((item) => merging.copy(item))];
      } else if (isItems(known) && isItems(value)) {
        merging.merge(known, value);
      } else if (value !== undefined || known === undefined) {
        target[name] = merging.copy(value);
      }
    }
    return target;
  },
};

type TextTool = (text: string, settings: Items) => Item;
const flags = ({ caseInsensitive, replaceAll }: Items) =>
  `${caseInsensitive === true ? "i" : ""}${replaceAll === true ? "g" : ""}`;
const endOf = ({ end }: Items) =>
  end === null || end === undefined ? undefined : numberIn(end);
const textTools = new Map<Item, TextTool>([
  ["indexOf", (text, { searchValue }) => text.indexOf(String(searchValue))],
  [
    "lastIndexOf",
    (text, { searchValue }) => text.lastIndexOf(String(searchValue)),
  ],
  [
    "regexMatch",
    (text, { caseInsensitive, regexInput }) => {
      const found = expressionOf(
        wordOf(regexInput),
        caseInsensitive ? "i" : ""
      ).exec(text);
      if (!found) {
        throw new TypeError("The expression does not match.");
      }
      return found[0];
    },
  ],
  [
    "regexReplace",
    (text, settings) =>
      text.replace(
        expressionOf(wordOf(settings.regexInput), flags(settings)),
        String(settings.replacementValue)
      ),
  ],
  [
    "simpleReplace",
    (text, { replaceAll, replacementValue, searchValue }) => {
      const search = String(searchValue);
      const replacement = String(replacementValue);
      return replaceAll === true
        ? text.replaceAll(search, replacement)
        : text.replace(search, replacement);
    },
  ],
  [
    "slice",
    (text, settings) => text.slice(numberIn(settings.start), endOf(settings)),
  ],
  ["split", (text, { delimiter }) => text.split(String(delimiter))],
  [
    "substring",
    (text, settings) =>
      text.slice(
        ...[
          Math.max(0, numberIn(settings.start)),
          Math.max(0, endOf(settings) ?? text.length),
        ].toSorted((first, second) => first - second)
      ),
  ],
]);
const listTools = new Map<Item, (list: Item[], settings: Items) => Item>([
  ["arrayPop", (list) => list.pop()],
  ["arrayShift", (list) => list.shift()],
  [
    "join",
    (list, { delimiter }) =>
      // An absent delimiter gives commas.
      list.join(delimiter === undefined ? "," : String(delimiter)),
  ],
  [
    "slice",
    (list, settings) => list.slice(numberIn(settings.start), endOf(settings)),
  ],
]);
const convert = (settings: Items): Item => {
  const { operator, sourceValue: value } = settings;
  if (operator === "length") {
    return isList(value) || isWord(value) ? value.length : 0;
  }
  if (isList(value)) {
    const tool = listTools.get(operator);
    return tool ? tool(value, settings) : value;
  }
  const text = isAmount(value) ? String(value) : value;
  const tool = textTools.get(operator);
  if (!isWord(text) || !tool) {
    // The original turns numbers into text before every text operation.
    return tool || operator === "slice" ? text : value;
  }
  return tool(text, settings);
};

const attributeOf = (element: Element, name: string): Item => {
  if (name.toLowerCase() === "value" && isSecret(element)) {
    return;
  }
  if (name === "text") {
    return memberOf(element, "innerText") || element.textContent;
  }
  return name in element ? memberOf(element, name) : element.getAttribute(name);
};
const stored = (host: AdobeHost, area: StorageArea, name: Item) => {
  try {
    return host[area].getItem(wordOf(name));
  } catch {
    return null;
  }
};

export interface ElementParts {
  host: AdobeHost;
  turbine: Turbine;
  visits: () => Visits;
}
export const createElements = ({ host, turbine, visits }: ElementParts) => {
  const { location } = host;
  return {
    conditionalValue: (settings) =>
      compareValues(settings)
        ? settings.conditionalValue
        : settings.fallbackValue,
    constant: ({ value }) => value,
    cookie: ({ name }) => readSatelliteCookie(wordOf(name)),
    customCode({ source }, event) {
      if (!isProcedure(source)) {
        throw new TypeError("settings.source is not a function");
      }
      // SAFETY: The code of a data element takes the event and returns the value.
      return (source as (given: typeof event) => Item)(event);
    },
    deviceAttributes({ attribute }) {
      const { clientHeight, clientWidth } = document.documentElement;
      return new Map<Item, string>([
        ["screenSize", `${host.screen.width}x${host.screen.height}`],
        ["windowSize", `${clientWidth}x${clientHeight}`],
      ]).get(attribute);
    },
    domAttribute({ elementProperty, elementSelector }) {
      const element = document.querySelector(wordOf(elementSelector));
      return element
        ? attributeOf(element, wordOf(elementProperty))
        : undefined;
    },
    javascriptTools: convert,
    javascriptVariable: ({ path }) => memberAt(host, wordOf(path)),
    localStorage: ({ name }) => stored(host, "localStorage", name),
    mergedObjects: ({ objects }) => {
      const result: Items = {};
      for (const item of itemList(objects)) {
        if (isItems(item)) {
          merging.merge(result, item);
        } else if (isList(item) || isWord(item)) {
          merging.merge(result, Object.fromEntries(Object.entries(item)));
        }
      }
      return result;
    },
    pageInfo: ({ attribute }) =>
      new Map<Item, string>([
        ["hostname", location.hostname],
        ["pathname", location.pathname],
        ["protocol", location.protocol],
        ["referrer", document.referrer],
        ["title", document.title],
        ["url", location.href],
      ]).get(attribute),
    queryStringParameter({ caseInsensitive, name }) {
      const query = parseQuery(location.search);
      const wanted = wordOf(name);
      const key = caseInsensitive
        ? Object.keys(query).find(
            (known) => known.toLowerCase() === wanted.toLowerCase()
          )
        : wanted;
      return key === undefined ? undefined : query[key];
    },
    randomNumber(settings) {
      const min = Math.ceil(Number(settings.min));
      const max = Math.floor(Number(settings.max));
      return min > max
        ? Number.NaN
        : Math.floor(Math.random() * (max - min + 1)) + min;
    },
    runtimeEnvironment({ attribute }, event) {
      const readers = new Map<Item, () => Item>([
        ["DCRIdentifier", () => event.identifier],
        ["buildDate", () => turbine.buildInfo.buildDate],
        ["environmentStage", () => turbine.environment.stage],
        ["eventDetail", () => event.detail],
        ["eventType", () => event.$type],
        ["propertyId", () => turbine.property.id],
        ["propertyName", () => turbine.property.name],
        ["ruleId", () => event.$rule?.id],
        ["ruleName", () => event.$rule?.name],
      ]);
      return readers.get(attribute)?.();
    },
    sessionStorage: ({ name }) => stored(host, "sessionStorage", name),
    visitorBehavior({ attribute }) {
      const known = visits();
      const readers = new Map<Item, () => Item>([
        ["isNewVisitor", known.isNew],
        ["landingPage", known.landingPage],
        ["lifetimePageViewCount", known.lifetimeViews],
        ["minutesOnSite", known.minutes],
        ["sessionCount", known.sessions],
        ["sessionPageViewCount", known.sessionViews],
        ["trafficSource", known.source],
      ]);
      return readers.get(attribute)?.();
    },
  } satisfies Record<string, ModuleRun>;
};
