import { isFields, isNumber, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  lightRequired,
  lightVariables,
  linkVariables,
  parameterOf,
  variables,
} from "./tracker-names.js";
import { escapeText } from "./tracker-text.js";
import { namesIn, textIn } from "./tracker-types.js";
import type { Member, Tracker, TrackerVisitor } from "./tracker-types.js";

/** Read a variable that holds dotted keys. */
export const fieldsIn = (member: Member): Fields | undefined =>
  // SAFETY: Only objects that the page or this client built with named values reach these variables.
  Object.prototype.toString.call(member) === "[object Object]"
    ? (member as Fields)
    : undefined;

const longest = 255;
const hierarchy = /^hier\d+$/u;
const profileNames =
  /^(?:(?:prop|eVar|list|hier)\d+|transactionID|channel|campaign)$/u;

interface Branch {
  /** Only these full paths may be sent. */
  allowed?: ReadonlySet<string> | undefined;
  name: string;
  path?: string;
  prefix?: string;
}
const leaf = (key: string, value: Value, path?: string) => {
  const text =
    path === "retrieveLightData" && hierarchy.test(key)
      ? textIn(value).slice(0, longest)
      : textIn(value);
  const name =
    path === "retrieveLightData" && profileNames.test(key)
      ? parameterOf(key)
      : key;
  return `&${escapeText(name)}=${escapeText(text)}`;
};

/** Write dotted keys as nested `&name.` and `&.name` groups. */
export const nestedQuery = (
  data: Fields | undefined,
  { allowed, name, path, prefix = "" }: Branch
): string => {
  const groups = new Set<string>();
  const parts: string[] = [];
  let opened = false;
  for (const [key, value] of Object.entries(data ?? {})) {
    const known = !allowed || allowed.has(`${path ? `${path}.` : ""}${key}`);
    if (!key.startsWith(prefix) || !value || !known) {
      continue;
    }
    opened = true;
    const rest = key.slice(prefix.length);
    const dot = rest.indexOf(".");
    if (dot > 0) {
      const group = rest.slice(0, dot);
      if (!groups.has(group)) {
        groups.add(group);
        parts.push(
          nestedQuery(data, {
            allowed,
            name: group,
            path: path ?? "",
            prefix: `${prefix}${group}.`,
          })
        );
      }
    } else if (rest) {
      parts.push(leaf(rest, value, path));
    }
  }
  return opened ? `&${name}.${parts.join("")}&.${name}` : "";
};

const eventName = (event: string) => /^[^=:]*/u.exec(event)?.[0] ?? event;

/** Choose the variables of a request. Links send only what they were told to send. */
export const selection = (tracker: Tracker) => {
  const light = Boolean(tracker.lightProfileID);
  const link = !light && Boolean(tracker.pe || tracker.linkType);
  const configured = textIn(
    light ? tracker.lightTrackVars : link && tracker.linkTrackVars
  );
  const events = link ? textIn(tracker.linkTrackEvents) : "";
  const allowed = configured
    ? new Set([
        ...namesIn(configured),
        ...(light ? lightRequired : linkVariables),
        ...(events ? ["events"] : []),
      ])
    : undefined;
  return {
    allowed,
    events: events ? new Set(namesIn(events)) : undefined,
    names: light ? lightVariables : variables,
  };
};

export interface QuerySources {
  /** The Activity Map and link data that follows the link variables. */
  activity: string;
  /** Milliseconds that the previous request took. */
  lastResponse?: number | undefined;
  visitor: TrackerVisitor | undefined;
}

const eventText = (
  value: string,
  extra: string,
  allowed: ReadonlySet<string> | undefined
) => {
  const all = [value, extra].filter(Boolean).join(",");
  return allowed
    ? namesIn(all)
        .filter((event) => allowed.has(eventName(event)))
        .join(",")
    : all;
};
const nestedNames = new Set([
  "clientHints",
  "contextData",
  "events2",
  "retrieveLightData",
]);
/** Some variables are cut, joined or dropped before they are sent. */
const adjust = (tracker: Tracker, name: string, value: string) => {
  if (nestedNames.has(name)) {
    return "";
  }
  if (hierarchy.test(name)) {
    return value.slice(0, longest);
  }
  switch (name) {
    case "lightIncrementBy":
    case "lightStoreForSeconds": {
      return tracker.lightProfileID ? value : "";
    }
    case "pageURL": {
      if (value.length > longest) {
        tracker.pageURLRest = value.slice(longest);
      }
      return value.slice(0, longest);
    }
    case "visitorMigrationServer": {
      return tracker.ssl && tracker.visitorMigrationServerSecure ? "" : value;
    }
    case "visitorMigrationServerSecure": {
      return !tracker.ssl && tracker.visitorMigrationServer ? "" : value;
    }
    default: {
      return value;
    }
  }
};
const customerQuery = (visitor: TrackerVisitor | undefined) => {
  const customers = Object.entries(visitor?.getCustomerIDs?.() ?? {}).flatMap(
    ([source, { authState, id }]) => [
      [`${source}.id`, id],
      [`${source}.as`, authState],
    ]
  );
  return nestedQuery(Object.fromEntries(customers), { name: "cid" });
};
const nestedVariable = (
  tracker: Tracker,
  name: string,
  allowed: ReadonlySet<string> | undefined
) => {
  const nested = (short: string, extra: string[] = []) =>
    nestedQuery(fieldsIn(tracker[name]), {
      allowed: allowed && new Set([...allowed, ...extra]),
      name: short,
      path: name,
    });
  if (name === "clientHints") {
    const hints = tracker.collectHighEntropyUserAgentHints
      ? Object.keys(tracker.clientHints ?? {})
      : [];
    return nested(
      "h",
      hints.map((hint) => `clientHints.${hint}`)
    );
  }
  if (name === "contextData") {
    return nested("c");
  }
  return name === "retrieveLightData" && tracker.retrieveLightProfiles
    ? nested("mts")
    : "";
};

/** Build everything between the clock and the end mark of a request. */
export const trackerQuery = (
  tracker: Tracker,
  { activity, lastResponse, visitor }: QuerySources
) => {
  const { allowed, events, names } = selection(tracker);
  const extraEvents = tracker.lightProfileID ? "" : textIn(tracker.events2);
  const parts = [customerQuery(visitor)];
  if (tracker.AudienceManagement?.isReady()) {
    parts.push(
      nestedQuery(tracker.AudienceManagement.getEventCallConfigParams(), {
        name: "d",
      })
    );
  }
  const add = (name: string) => {
    const fallback =
      name === "marketingCloudOrgID" ? visitor?.marketingCloudOrgID : undefined;
    const value = textIn(tracker[name] || fallback);
    const present = value || (name === "events" && extraEvents);
    if (!present || (allowed && !allowed.has(name))) {
      return;
    }
    parts.push(nestedVariable(tracker, name, allowed));
    const text =
      name === "events"
        ? eventText(value, extraEvents, events)
        : adjust(tracker, name, value);
    if (text) {
      parts.push(
        `&${parameterOf(name)}=${name.startsWith("pev") ? text : escapeText(text)}`
      );
    }
  };
  for (const name of names) {
    add(name);
    if (name === "pev3") {
      parts.push(activity);
    }
  }
  if (lastResponse) {
    parts.push(`&lrt=${lastResponse}`);
  }
  return parts.join("");
};

const marks = /\{(?<open>%?)(?<name>.*?)(?<close>%?)\}/gu;
/** Fill in the clock marks of destinations that Analytics returned. */
export const fillMarks = (address: string, clock: () => string) =>
  address.replaceAll(marks, (_, open: string, name: string) => {
    if (open && name === "timezone_offset") {
      return String(new Date().getTimezoneOffset());
    }
    return open && name === "timestampz" ? escapeText(clock()) : "";
  });

export const destinationsOf = (data: Fields) =>
  listOf(data.dests).filter(isFields);
export const positive = (value: Member, fallback: number) => {
  const amount = isNumber(Number(value)) ? Number(value) : 0;
  return amount > 0 ? amount : fallback;
};
