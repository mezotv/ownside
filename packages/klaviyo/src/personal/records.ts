import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { origin } from "../api.js";
import { readReply } from "../replies.js";

/** How Klaviyo's API names the visitor. */
export interface Person {
  _kx?: string | undefined;
  anonymous_id?: string | undefined;
  email?: string | undefined;
  external_id?: string | undefined;
  phone_number?: string | undefined;
}
export type Reading =
  | { status: "empty" | "unauthorized" }
  | { data: Fields; status: "found" };

export const contacts = ["email", "phone_number", "external_id"] as const;
const keys = [...contacts, "_kx"] as const;
const nothing: Reading = { status: "empty" };
/** The members that every profile has, even without a value. */
const standard = [
  "email",
  "phone_number",
  "external_id",
  "anonymous_id",
  "first_name",
  "last_name",
  "organization",
  "locale",
  "title",
  "image",
  "created",
  "updated",
  "last_event_date",
  "location",
];

const quote = (text: string) => `'${text.replaceAll("'", String.raw`\'`)}'`;

const read = async (
  token: string,
  signal: AbortSignal,
  path: string,
  query: Record<string, string>,
  revision: string
): Promise<Value[] | "unauthorized" | undefined> => {
  const address = new URL(`${origin}api/${path}/`);
  for (const [name, value] of Object.entries(query)) {
    address.searchParams.set(name, value);
  }
  try {
    const response = await fetch(address.toString(), {
      headers: { Authorization: `Bearer ${token}`, revision },
      signal,
    });
    if (response.status === 401) {
      return "unauthorized";
    }
    return response.ok
      ? listOf(parseFields(await readReply(response))?.data)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Compare a profile with the visitor. A different value rules it out. */
const compare = (attributes: Fields, person: Person) => {
  const known = contacts.filter((name) => person[name]);
  const present = known.filter((name) => attributes[name]);
  if (present.some((name) => attributes[name] !== person[name])) {
    return "other";
  }
  if (present.length === known.length) {
    return "same";
  }
  return present.length > 0 ? "similar" : "other";
};

/** The profile of the visitor. Several candidates count only if one fits fully. */
export const readProfile = async (
  token: string,
  person: Person,
  signal: AbortSignal
): Promise<Reading> => {
  const key = keys.find((name) => person[name]);
  if (!key) {
    return nothing;
  }
  const profiles = await read(
    token,
    signal,
    "profiles",
    { filter: `equals(${key},${quote(person[key] ?? "")})` },
    "2024-10-15"
  );
  if (profiles === "unauthorized") {
    return { status: "unauthorized" };
  }
  const candidates = (profiles ?? [])
    .map(fieldsOf)
    .map((profile) => {
      const attributes = fieldsOf(profile.attributes);
      return { attributes, id: profile.id, match: compare(attributes, person) };
    })
    .filter(({ match }) => match !== "other");
  const fitting =
    candidates.length === 1
      ? candidates
      : candidates.filter(({ match }) => match === "same");
  const [profile] = fitting;
  if (!profile || fitting.length > 1) {
    return nothing;
  }
  const { attributes, id } = profile;
  return {
    data: {
      ...fieldsOf(attributes.properties),
      ...Object.fromEntries(
        standard.map((name) => [name, attributes[name] ?? null])
      ),
      KlaviyoID: id,
      "Phone Number": attributes.phone_number ?? null,
      id,
    },
    status: "found",
  };
};

/** The properties of the latest event of one kind. */
export const readEvent = async (
  token: string,
  metricId: string,
  profileId: string,
  signal: AbortSignal
): Promise<Reading> => {
  const events = await read(
    token,
    signal,
    "events",
    {
      "fields[event]": "event_properties",
      filter: `and(equals(metric_id,${quote(metricId)}),equals(profile_id,${quote(profileId)}))`,
      "page[size]": "1",
      sort: "-datetime",
    },
    "2026-10-15"
  );
  if (events === "unauthorized") {
    return { status: "unauthorized" };
  }
  const [event] = (events ?? []).map(fieldsOf);
  const data = fieldsOf(event?.attributes).event_properties;
  return isFields(data) ? { data, status: "found" } : nothing;
};

export const profileIdOf = (profile: Fields | undefined) => textOf(profile?.id);
