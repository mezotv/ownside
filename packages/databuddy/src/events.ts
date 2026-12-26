import { fieldsOf, isFields, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  cleanAddress,
  cleanText,
  maskPath,
  withoutQuery,
} from "./addresses.js";
import { sessionShare } from "./checksums.js";
import type { EventKind } from "./delivery.js";
import type { DatabuddyOptions, EventHook } from "./options.js";

export type PreparedKind = EventKind | "outgoing_link";

const sampledKinds = new Set<PreparedKind>([
  "engagement",
  "error",
  "network",
  "page",
  "web_vital",
]);
const addressFields: Record<PreparedKind, readonly string[]> = {
  engagement: ["path"],
  error: ["path", "filename"],
  event: ["path"],
  network: ["path", "url"],
  outgoing_link: ["path", "referrer", "href"],
  page: ["path", "referrer"],
  web_vital: ["path"],
};
const smallestSide = 240;
const largestSide = 10_000;
const isSide = (length: number) =>
  length >= smallestSide && length <= largestSide;

/** Copy an event the way it will be sent. Undefined when it is not a plain record. */
export const copyEvent = (event: Value) => {
  try {
    return parseFields(JSON.stringify(event));
  } catch {
    // Events with loops or large integers cannot be sent.
  }
};

/** A hook that throws drops the event, like one that returns false. */
const isKept = (hook: EventHook, event: Fields) => {
  try {
    return hook(event) !== false;
  } catch {
    return false;
  }
};

/** Run a hook on a copy of the event. It sees the kind of the event as its type. */
export const applyHook = (
  hook: EventHook,
  kind: PreparedKind,
  event: Fields
) => {
  const { type } = event;
  event.type = kind;
  if (!isKept(hook, event)) {
    return;
  }
  event.type = type;
  return copyEvent(event);
};

export const describeOrigin = (
  { origin, pathname }: Pick<URL, "origin" | "pathname">,
  patterns: readonly string[] | undefined
) => origin + maskPath(pathname, patterns);
export const currentPath = ({
  maskPatterns,
  trackHashChanges,
}: DatabuddyOptions) =>
  describeOrigin(location, maskPatterns) +
  (trackHashChanges ? location.hash : "");

export const describePage = (
  options: DatabuddyOptions,
  parameters: Fields
): Fields => {
  const { innerHeight, innerWidth } = window;
  return {
    language: navigator.language,
    path: currentPath(options),
    referrer: withoutQuery(document.referrer),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    title: document.title,
    viewport_size:
      isSide(innerWidth) && isSide(innerHeight)
        ? `${innerWidth}x${innerHeight}`
        : undefined,
    ...parameters,
  };
};

export interface EventVisitor {
  anonymousId: string | undefined;
  /** The provider's user is stored, but the provider has not confirmed them yet. */
  isUnconfirmed: boolean;
  profileId: string | null;
  sessionId: string | undefined;
}

const isSampled = (rate: number, sessionId: string | undefined) =>
  rate >= 1 || (sessionId !== undefined && sessionShare(sessionId) < rate);
const remove = (fields: Fields, names: readonly string[]) => {
  for (const name of names) {
    Reflect.deleteProperty(fields, name);
  }
};
const removeGroups = (fields: Fields) =>
  remove(
    fields,
    Object.keys(fields).filter((name) => name.startsWith("group_"))
  );

const cleanAddresses = (
  event: Fields,
  kind: PreparedKind,
  { maskPatterns: patterns, trackHashChanges = false }: DatabuddyOptions
) => {
  for (const name of addressFields[kind]) {
    const address = event[name];
    if (isText(address) && address) {
      event[name] = cleanAddress(address, {
        keepHash: name === "path" && trackHashChanges,
        origin: location.origin,
        patterns,
        ...(name === "filename" && { relativeTo: location.href }),
      });
    }
  }
};
const cleanTexts = (error: Fields, patterns: readonly string[] | undefined) => {
  for (const name of ["message", "stack"]) {
    const text = error[name];
    if (isText(text)) {
      error[name] = cleanText(text, { origin: location.origin, patterns });
    }
  }
};
const passesFilter = ({ filter }: DatabuddyOptions, event: Fields) => {
  try {
    return !filter || filter(event);
  } catch {
    return false;
  }
};

/** Add the visitor, clean addresses and apply the site's own rules to an event. */
export const prepareEvent = (
  options: DatabuddyOptions,
  kind: PreparedKind,
  event: Fields,
  visitor: EventVisitor
) => {
  const {
    beforeSend,
    maskPatterns,
    samplingRate = 1,
    stripParams = [],
  } = options;
  const isEvent = kind === "event";
  const mayDrop =
    sampledKinds.has(kind) || (isEvent && event.name === "$flag_evaluated");
  if (mayDrop && !isSampled(samplingRate, visitor.sessionId)) {
    return;
  }
  const prepared = copyEvent({
    ...event,
    anonymizeVisitorIds: options.anonymizeVisitorIds,
    anonymousId: visitor.anonymousId,
    sessionId: visitor.sessionId,
    ...((isEvent || kind === "page") && {
      profileId: visitor.profileId ?? undefined,
    }),
  });
  if (!prepared) {
    return;
  }
  cleanAddresses(prepared, kind, options);
  const properties = fieldsOf(prepared.properties);
  if (visitor.isUnconfirmed) {
    removeGroups(kind === "page" ? prepared : properties);
  }
  if (kind === "error") {
    cleanTexts(prepared, maskPatterns);
  } else if (isEvent && prepared.name === "error") {
    cleanTexts(properties, maskPatterns);
  }
  remove(prepared, stripParams);
  remove(properties, stripParams);
  if (kind === "page" && !passesFilter(options, prepared)) {
    return;
  }
  return beforeSend ? applyHook(beforeSend, kind, prepared) : prepared;
};

const longestProperties = 32_768;
/** Tell with page events whether the session is being recorded. */
export const addReplayStatus = (event: Fields, status: Fields | undefined) => {
  const { properties } = event;
  const isUsable =
    properties === undefined ||
    properties === null ||
    (isFields(properties) && !Object.hasOwn(properties, "$replay"));
  if (!status || !isUsable) {
    return event;
  }
  const extended = { ...fieldsOf(properties), $replay: status };
  return JSON.stringify(extended).length <= longestProperties
    ? { ...event, properties: extended }
    : event;
};
