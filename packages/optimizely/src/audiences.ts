import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesSchedule } from "./clock.js";
import { compareText, evaluate } from "./conditions.js";
import { readPath } from "./profile.js";
import type { Audience, Campaign, Condition } from "./project.js";
import { fillLazily } from "./providers.js";
import { audienceRules } from "./rule-specs.js";
import { isSatisfied } from "./rules.js";
import type { Rule } from "./rules.js";
import type { Runtime } from "./runtime.js";
import { matchesUrl } from "./urls.js";

interface Matcher {
  /** Parts of the profile without which the answer is still open. */
  needs?: string[];
  match: (condition: Fields, profile: Fields) => boolean;
}

const textValue = (value: Value) => {
  if (value === null || value === undefined) {
    return value;
  }
  return isText(value) ? value : String(value);
};
const compareCondition = ({ match, value }: Fields, actual: Value) =>
  compareText(textValue(value), textValue(match), textValue(actual));

const versionParts = (version: string) => version.split(".");
/** Compare only as many parts as the condition names. */
const matchesVersion = (actual: string, wanted: string) => {
  const parts = versionParts(actual);
  return (
    !wanted ||
    versionParts(wanted).every((part, index) => {
      const own = parts[index];
      return (
        own !== undefined && (own === part || Number(own) === Number(part))
      );
    })
  );
};

const nations = { EN: "ENG", NI: "NIR", SC: "SCT", WA: "WLS" } satisfies Record<
  string,
  string
>;
const cityName = (city: string) =>
  city.trim().replaceAll(/\s+/gu, "").toUpperCase().replace(/CITY$/u, "");
/** A location is `country|region|city|continent|area`, cut after its last part. */
const matchesPlace = (value: string, place: Fields) => {
  const parts = value.split("|").map((part) => part.trim());
  const [country = "", code = "", city = "", continent = "", area = ""] = parts;
  const nation = Object.entries(nations).find(([key]) => key === code)?.[1];
  const region = country === "GB" ? (nation ?? code) : code;
  const inCountry = place["country"] === country;
  switch (parts.length) {
    case 1: {
      return inCountry;
    }
    case 2: {
      return inCountry && place["region"] === region;
    }
    case 3: {
      return (
        inCountry &&
        (!region || place["region"] === region) &&
        cityName(String(place["city"] || "")) === cityName(city)
      );
    }
    case 4: {
      return place["continent"] === continent;
    }
    case 5: {
      return place["dma"] === area;
    }
    default: {
      return false;
    }
  }
};

const custom: Matcher = {
  match(condition, { custom: attributes }) {
    const item = fieldsOf(attributes)[String(condition["name"])];
    return compareCondition(condition, isFields(item) ? item["value"] : item);
  },
};
const direct = (name: string): Matcher => ({
  match: ({ value }, profile) => profile[name] === value,
  needs: [name],
});

const matchers = {
  behavior: {
    match({ value }, { events }) {
      const spec = fieldsOf(parseValue(String(value)));
      const legacy: object = spec;
      // SAFETY: Specifications without a version already have the form of a rule.
      const rules = spec["version"] ? audienceRules(spec) : [legacy as Rule];
      const records = listOf(events).map(fieldsOf);
      return rules.every((rule) => isSatisfied(rule, records));
    },
    needs: ["events"],
  },
  browser_version: {
    match({ value }, { browserId, browserVersion }) {
      const wanted = String(value);
      const id = String(browserId);
      return (
        wanted.startsWith(id) &&
        matchesVersion(String(browserVersion), wanted.slice(id.length))
      );
    },
    needs: ["browserVersion", "browserId"],
  },
  campaign: {
    match: (condition, { campaign }) => compareCondition(condition, campaign),
    needs: ["campaign"],
  },
  custom_attribute: custom,
  custom_dimension: custom,
  device: direct("device"),
  device_type: direct("device_type"),
  first_session: {
    match: (_condition, { first_session: first }) => Boolean(first),
    needs: ["first_session"],
  },
  language: {
    match: ({ value }, { language }) =>
      String(language || "")
        .toLowerCase()
        .includes(String(value)),
    needs: ["language"],
  },
  location: {
    match: ({ value }, { location: place }) =>
      matchesPlace(String(value), fieldsOf(place)),
    needs: ["location"],
  },
  platform: {
    match: ({ value }, { platform }) =>
      String(value).split("_")[0] === fieldsOf(platform)["name"],
    needs: ["platform"],
  },
  referrer: {
    match: ({ match, value }, { referrer }) =>
      referrer !== null &&
      matchesUrl(String(referrer), {
        match: String(match),
        value: String(value),
      }),
    needs: ["referrer"],
  },
  source_type: {
    match: (condition, { source_type: source }) =>
      compareCondition(condition, source),
    needs: ["source_type"],
  },
  third_party_dimension: {
    match: ({ match, value }, { segments }) =>
      match === "qualified" && listOf(segments).includes(value),
    needs: ["segments"],
  },
  time_and_day: {
    match: ({ value }, { currentTimestamp: now }) =>
      matchesSchedule(String(value), new Date(Number(now))),
    needs: ["currentTimestamp"],
  },
} satisfies Record<string, Matcher>;
type ConditionType = keyof typeof matchers;
const isKnown = (type: string): type is ConditionType =>
  Object.hasOwn(matchers, type);
const matcherOf = (type: string): Matcher | undefined =>
  isKnown(type) ? matchers[type] : undefined;
/** The part of the profile that a condition reads, for the bandit features. */
export const fieldOfCondition = (type: string) =>
  matcherOf(type)?.needs?.[0] ?? type;

const conditionsOf = (condition: Condition): Fields[] => {
  if (Array.isArray(condition)) {
    return condition.flatMap(conditionsOf);
  }
  return isFields(condition) ? [condition] : [];
};
const typesOf = ({ conditions }: Audience) =>
  conditionsOf(conditions).map(({ type }) => String(type));

/** Whether the visitor is in an audience, or undefined while data is missing. */
export const audienceAnswer = (runtime: Runtime, audience: Audience) => {
  const { log, visitor } = runtime;
  try {
    return evaluate<Fields | string | null>(
      audience.conditions,
      (condition) => {
        const type = isFields(condition) ? String(condition["type"]) : "";
        const matcher = matcherOf(type);
        if (!matcher) {
          throw new Error(`Audience / No matcher found for type=${type}`);
        }
        const missing = matcher.needs?.some(
          (name) => readPath(visitor.profile, [name]) === undefined
        );
        return missing
          ? undefined
          : matcher.match(fieldsOf(condition), visitor.profile);
      }
    );
  } catch (error) {
    log.error("Error evaluating audience", String(error));
    return false;
  }
};

export const audiencesOf = ({ catalog }: Runtime, campaign: Campaign) => {
  const ids = (condition: Condition | undefined): string[] => {
    if (Array.isArray(condition)) {
      return condition.flatMap(ids);
    }
    return isText(condition) ? [condition] : [];
  };
  const operators = new Set(["and", "or", "not"]);
  const related = new Set(
    campaign.experiments
      .flatMap(({ audienceIds }) => ids(audienceIds))
      .filter((id) => !operators.has(id))
  );
  return [...related].flatMap((id) => catalog.audiences[id] ?? []);
};

/** Work out the audiences of a campaign, waiting for late data when needed. */
export const whenAudiencesKnown = (
  runtime: Runtime,
  campaign: Campaign,
  task: (audiences: Audience[]) => void
) => {
  const { signal, usage, visitor } = runtime;
  const audiences = audiencesOf(runtime, campaign);
  const types = new Set(audiences.flatMap(typesOf));
  const known = [...types].filter(isKnown);
  if (known.length) {
    usage.feature("audiences", known, campaign.id);
  }
  fillLazily(runtime, types);
  const missing = new Set(
    known
      .flatMap((type) => matcherOf(type)?.needs ?? [])
      .filter((name) => visitor.profile[name] === undefined)
  );
  const waiting = [...missing].flatMap(
    (name) => visitor.pending.get(name) ?? []
  );
  if (!waiting.length) {
    task(audiences);
    return;
  }
  const settled = new AbortController();
  const finish = () => {
    if (!settled.signal.aborted && !signal.aborted) {
      settled.abort();
      task(audiences);
    }
  };
  later(signal, campaign.activation?.timeout ?? 2000, finish);
  const check = async (arrival: Promise<void>) => {
    await arrival;
    const open = audiences.some(
      (audience) => audienceAnswer(runtime, audience) === undefined
    );
    if (!open) {
      finish();
    }
  };
  for (const arrival of waiting) {
    void check(arrival);
  }
};
