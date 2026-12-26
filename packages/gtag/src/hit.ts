import { fieldsOf, isFields, isNumber, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Entry } from "./batch.js";
import type { Query } from "./encoding.js";
import { readablePath, valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { describeItems } from "./items.js";
import {
  campaignNames,
  eventNames,
  itemEvents,
  requestNames,
  settingNames,
} from "./names.js";
import { textOfValue } from "./values.js";

/** Known members say 1 and 0 where custom ones say true and false. */
const shortText = (value: Value) => {
  if (value === true) {
    return "1";
  }
  return value === false ? "0" : textOfValue(value);
};

const campaignOf = (event: TagEvent): Fields => {
  const sources = [event.fields, event.config, event.shared];
  const source = sources.find((candidate) =>
    ["campaign", ...campaignNames].some((name) => candidate[name] !== undefined)
  );
  if (!source) {
    return {};
  }
  if (isFields(source.campaign)) {
    return Object.fromEntries(
      Object.entries(source.campaign).map(([name, value]) => [
        `campaign_${name}`.toLowerCase(),
        value,
      ])
    );
  }
  return Object.fromEntries(campaignNames.map((name) => [name, source[name]]));
};

/** Fields of the page. The config, event and set commands can replace all of them. */
export const pageFields = (event: TagEvent): Fields => {
  const { page } = event;
  const read = (name: string, fallback?: string) => {
    const value = valueOf(event, name) ?? fallback;
    return isPresent(value) ? readablePath(textOfValue(value)) : value;
  };
  return {
    ...campaignOf(event),
    page_location: read("page_location", page.location),
    page_path: read("page_path"),
    page_referrer: read("page_referrer", page.referrer || undefined),
    page_title: valueOf(event, "page_title") ?? page.title,
  };
};

/** Parameters that the page adds to an event, without settings and known names. */
const customFields = (event: TagEvent) => {
  const merged = { ...event.config, ...event.fields };
  return Object.entries(merged).filter(
    ([name, value]) =>
      value !== undefined &&
      (!settingNames.has(name) || (name === "user_data" && value === null)) &&
      !eventNames.has(name) &&
      !requestNames.has(name) &&
      !campaignNames.includes(name) &&
      name !== "campaign"
  );
};

export interface HitParts {
  event: TagEvent;
  /** Flags such as _fv and _ss that come before the parameters. */
  flags: Query;
  /** Milliseconds of engagement. */
  engaged?: number;
  /** Clean a value before it leaves the page. */
  redact: (value: Value) => Value;
  request: Query;
  session: Query;
  url: string;
  /** User properties that this property has already received. */
  userProperties: Map<string, string>;
}

const changedProperties = (
  event: TagEvent,
  {
    page,
    redact,
    sent,
  }: {
    page: Query;
    redact: HitParts["redact"];
    sent: Map<string, string>;
  }
) => {
  const query: Query = {};
  const properties = fieldsOf(valueOf(event, "user_properties"));
  for (const [name, value] of Object.entries(properties)) {
    const text = textOfValue(redact(value));
    if (value !== undefined && name === "user_id" && !page.uid) {
      page.uid = text;
    } else if (value !== undefined && sent.get(name) !== text) {
      sent.set(name, text);
      query[`${isNumber(value) ? "upn" : "up"}.${name}`] = text;
    }
  }
  return query;
};

/** Turn an event into the parts of a hit. */
export const describeHit = ({
  engaged = 0,
  event,
  flags,
  redact,
  request,
  session,
  url,
  userProperties,
}: HitParts): Entry => {
  const shopping = itemEvents.has(event.name);
  const custom: Query = {};
  const requested: Query = {};
  for (const [name, value] of customFields(event)) {
    const clean = redact(value);
    if (name.startsWith("_")) {
      requested[name] = shortText(clean);
    } else {
      custom[`${isNumber(value) ? "epn" : "ep"}.${name}`] = textOfValue(clean);
    }
  }
  for (const [name, short] of requestNames) {
    const value = valueOf(event, name);
    if (value !== undefined && name !== "client_id") {
      requested[short] = shortText(redact(value));
    }
  }
  const page: Query = { ...session };
  const members: Fields = {
    ...pageFields(event),
    currency: shopping
      ? valueOf(event, "currency")
      : (event.fields.currency ?? event.config.currency),
    user_id: valueOf(event, "user_id"),
  };
  for (const [name, value] of Object.entries(members)) {
    const short = eventNames.get(name);
    if (short && value !== undefined) {
      page[short] = shortText(redact(value));
    }
  }
  const properties = changedProperties(event, {
    page,
    redact,
    sent: userProperties,
  });
  return {
    event: {
      en: event.name,
      ...flags,
      ...(shopping
        ? Object.fromEntries(describeItems(valueOf(event, "items"), redact))
        : undefined),
      ...custom,
      _et: engaged > 0 ? `${engaged}` : undefined,
      ...properties,
    },
    page,
    request: { ...request, ...requested },
    url,
  };
};
