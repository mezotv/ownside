import { cookieEntries } from "@ownside/core/cookies";

import { limited } from "./clicks.js";
import { saveCookie } from "./cookies.js";
import type { CookieSettings } from "./cookies.js";

/** Clicks that older versions of Google Analytics keep, one cookie per property. */
interface AnalyticsClick {
  cookie: string;
  id: string;
  labels: string[];
  property: string;
  /** Seconds since the epoch. */
  time: number;
}
type Kind = "braid" | "click";

const names = {
  braid: /^_gac_gb_(?<property>UA-\d+-\d+)$/u,
  click: /^_gac_(?<property>UA-\d+-\d+)$/u,
};

const read = (kind: Kind): AnalyticsClick[] =>
  cookieEntries()
    .flatMap(([cookie, value]) => {
      const property = names[kind].exec(cookie)?.groups?.property;
      const [version, seconds, id, ...labels] = value.split(".");
      const time = Number(seconds) || 0;
      return property &&
        version === "1" &&
        id !== undefined &&
        time > 0 &&
        (kind === "braid" || labels.length === 0)
        ? [{ cookie, id, labels, property, time }]
        : [];
    })
    .toSorted((left, right) => right.time - left.time);

export const newestAnalyticsClick = (kind: Kind) => read(kind)[0]?.time ?? 0;

/** One text for each property. */
const describe = (values: readonly (readonly [string, string])[]) =>
  [...new Set(values.map(([property]) => property))]
    .map(
      (property) =>
        `${property}:${values
          .filter(([name]) => name === property)
          .map(([, value]) => value)
          .join(",")}`
    )
    .join(";") || undefined;

export const analyticsClicks = (kind: Kind) =>
  describe(read(kind).map(({ id, property }) => [property, id]));

/** Mark a conversion action as counted. Returns 1 for the properties that knew it. */
export const countAnalyticsBraids = (
  label: string,
  settings: CookieSettings
) => {
  const repeats = read("braid").map(
    ({ cookie, id, labels, property, time }) => {
      const known = labels.includes(label);
      if (!known) {
        saveCookie(
          cookie,
          ["1", time, id, ...labels, label].join("."),
          limited(settings),
          time * 1000
        );
      }
      return [property, known ? "1" : "0"] as const;
    }
  );
  return repeats.some(([, repeat]) => repeat === "1")
    ? describe(repeats)
    : undefined;
};
