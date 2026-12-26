import { isFlag, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { consentFields } from "./attributes.js";
import { reportedReferences } from "./references.js";
import type { AmazonAttributes, AmazonTcf } from "./types.js";

const endpoints = new Map([
  ["NA", "https://s.amazon-adsystem.com/iu3"],
  ["EU", "https://aax-eu.amazon-adsystem.com/s/iu3"],
  ["FE", "https://aax-fe.amazon-adsystem.com/s/iu3"],
]);
export const endpointOf = (region: string) =>
  endpoints.get(region.toUpperCase());

export interface EventDetails {
  attributes: AmazonAttributes;
  consent: Fields | undefined;
  endpoint: string;
  id: string;
  matchId: string | undefined;
  name: string;
  region: string;
  session: Record<string, string>;
  tag: string;
  tcf: AmazonTcf;
  token: string | undefined;
}

const reserved = new Set([...consentFields, "asi", "asioo"]);
const textual = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value)
    ? String(value)
    : JSON.stringify(value);

/** Add values that Amazon's tag writes without escaping, as a server would read them. */
const addRaw = (search: URLSearchParams, name: string, text: string) => {
  search.delete(name);
  for (const [key, value] of new URLSearchParams(`${name}=${text}`)) {
    search.append(key, value);
  }
};
const addAttributes = (
  search: URLSearchParams,
  attributes: AmazonAttributes
) => {
  if (Array.isArray(attributes)) {
    addRaw(search, "items", encodeURI(JSON.stringify(attributes)));
  }
  for (const [name, value] of Object.entries<Value>(attributes)) {
    if (!reserved.has(name) && (value || value === "")) {
      search.set(name, textual(value));
    }
  }
  if (!Array.isArray(attributes)) {
    const id = attributes.clientDedupeId || attributes.eventId;
    if (id && isText(id)) {
      search.set("clientDedupeId", id);
      search.set("eventId", id);
    }
  }
};

export const eventAddress = (event: EventDetails) => {
  const url = new URL(event.endpoint);
  const { searchParams: search } = url;
  search.set("pid", event.tag);
  search.set("event", event.name);
  addAttributes(search, event.attributes);
  if (event.matchId && !Object.hasOwn(event.attributes, "MATCH_ID")) {
    search.set("MATCH_ID", event.matchId);
  }
  for (const [name, value] of Object.entries(event.tcf)) {
    if (value && consentFields.includes(name)) {
      search.set(name, String(value));
    }
  }
  if (event.consent) {
    search.set("amazonConsentString", JSON.stringify(event.consent));
  }
  if (event.token) {
    addRaw(search, "amznToken", event.token);
  }
  const references = reportedReferences(event.region, Boolean(event.consent));
  if (references) {
    search.set("arefsSource", references.source);
    search.set("arefs", references.text);
  }
  search.set("eventSource", "amzn.js");
  search.set("uuid", event.id);
  for (const [name, value] of Object.entries(event.session)) {
    search.set(name, value);
  }
  return url;
};
