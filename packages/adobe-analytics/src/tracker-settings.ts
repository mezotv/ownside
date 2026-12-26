import { itemList, itemsOf, memberOf, wordOf } from "./items.js";
import type { Item, Items } from "./items.js";
import { parseQuery } from "./satellite-query.js";
import { textIn } from "./tracker-types.js";
import type { Tracker } from "./tracker-types.js";

const linkable =
  /^eVar\d+|prop\d+|hier\d+|campaign|purchaseID|channel|server|state|zip|pageType$/u;
const joined = (value: Item) => itemList(value).map(String).join(",");
const named = (value: Item) => String(memberOf(value, "name"));

/** `D=v1` lets the server copy one variable into another. */
const copied = (value: Item, prefix: string) => {
  const { kind, number } =
    /(?<kind>eVar|prop)(?<number>\d+)/u.exec(wordOf(value))?.groups ?? {};
  return kind ? `${prefix}${kind === "eVar" ? "v" : "c"}${number}` : undefined;
};
const eventText = (event: Item) => {
  const { id, name, value } = itemsOf(event);
  const label = id ? `${String(name)}:${String(id)}` : String(name);
  return value ? `${label}=${String(value)}` : label;
};
const mergeNames = (names: string[], known: string) =>
  [...new Set([...names, ...known.split(",")])].filter(
    (name) => name !== "None"
  );

/** Translate the variables of a rule into tracker variables. */
const translate = (properties: Items) => {
  const result: Items = {};
  const prefix = wordOf(properties.dynamicVariablePrefix) || "D=";
  const variables = (list: Item) => {
    for (const item of itemList(list)) {
      const { name, type, value } = itemsOf(item);
      result[String(name)] = type === "value" ? value : copied(value, prefix);
    }
  };
  const special = new Map<string, (value: Item) => void>([
    [
      "campaign",
      (given) => {
        const { type, value } = itemsOf(given);
        result.campaign =
          type === "queryParam"
            ? parseQuery(location.search)[String(value)]
            : value;
      },
    ],
    ["eVars", variables],
    [
      "events",
      (list) => {
        result.events = itemList(list).map(eventText).join(",");
      },
    ],
    [
      "hierarchies",
      (list) => {
        for (const item of itemList(list)) {
          const { delimiter, name, sections } = itemsOf(item);
          result[String(name)] = itemList(sections)
            .map(String)
            .join(delimiter === undefined ? "," : String(delimiter));
        }
      },
    ],
    ["props", variables],
  ]);
  for (const name of [
    "linkDownloadFileTypes",
    "linkExternalFilters",
    "linkInternalFilters",
  ]) {
    special.set(name, (list) => {
      result[name] = joined(list);
    });
  }
  for (const [name, value] of Object.entries(properties)) {
    const convert = special.get(name);
    if (convert) {
      convert(value);
    } else {
      result[name] = value;
    }
  }
  return result;
};

/** Set the variables of a rule and list them for link tracking. */
export const applyTrackerSettings = (tracker: Tracker, properties: Item) => {
  const given = itemsOf(properties);
  const next = translate(given);
  const events = itemList(given.events);
  if (next.events && tracker.events) {
    next.events = `${textIn(tracker.events)},${String(next.events)}`;
  }
  const names = Object.keys(next).filter((name) => linkable.test(name));
  if (events.length) {
    names.push("events");
  }
  const linkTrackVars = mergeNames(names, textIn(tracker.linkTrackVars))
    .filter(Boolean)
    .join(",");
  if (linkTrackVars) {
    next.linkTrackVars = linkTrackVars;
  }
  const linkTrackEvents = mergeNames(
    events.map(named),
    textIn(tracker.linkTrackEvents)
  ).join(",");
  if (linkTrackEvents) {
    next.linkTrackEvents = linkTrackEvents;
  }
  Object.assign(tracker, next);
};
