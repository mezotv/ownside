import { isFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const shortNames = new Map([
  ["userId", "u"],
  ["sessionId", "s"],
  ["lastEventTime", "let"],
  ["sessionProperties", "sp"],
  ["pageviewProperties", "pp"],
  ["time", "ts"],
  ["referrer", "r"],
  ["search_keyword", "e"],
  ["source", "us"],
  ["medium", "um"],
  ["term", "ut"],
  ["content", "uc"],
  ["campaign", "ua"],
  ["initial_pageview_info", "ipi"],
  ["title", "t"],
  ["domain", "d"],
  ["path", "h"],
  ["query", "q"],
  ["hash", "g"],
  ["source_properties", "spx"],
  ["screen_height", "sch"],
  ["screen_width", "scw"],
  ["identity", "i"],
]);
const longNames = new Map(
  [...shortNames].map(([long, short]) => [short, long])
);

const rename = (value: Value, names: ReadonlyMap<string, string>): Value =>
  isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, member]) => [
          names.get(key) ?? key,
          rename(member, names),
        ])
      )
    : value;
/** Save room in cookies. */
export const abbreviate = (value: Value) => rename(value, shortNames);
export const expand = (value: Value) => rename(value, longNames);
