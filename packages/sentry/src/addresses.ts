import { isCallable } from "@ownside/core/callable";
import { EventType } from "@ownside/replay/protocol";

import type { Client } from "./client.js";
import {
  inspect,
  isPlain,
  isPrimitive,
  isString,
  member,
  objectOf,
} from "./detail.js";
import type { Detail, Loose } from "./detail.js";
import type { Envelope } from "./envelope.js";
import type { SentryEvent } from "./events.js";
import { normalize } from "./normalize.js";
import { asMethod } from "./patch.js";
import type { RecordedEvent } from "./replay-events.js";
import { filterQuery, filterUrl } from "./urls.js";
import type { CollectBehavior } from "./urls.js";

type Clean = (text: string, key: string) => string;

const sheetAddress =
  /(?<open>(?:@import\s+)?url\(\s*|@import\s+)(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<plain>[^"')\s]*))/giu;
/** An address in a text ends at the first of these characters. */
const token = /[^\s"'<>`]+/gu;
const schemeAtEnd = /\b[a-z][a-z\d+.-]{0,30}$/iu;
const longestScheme = 31;
const pathStart = /(?<![\w./:%-])\.{0,2}\//iu;
const bareStart = /(?<![\w./:%-])\/{2,}[^/?#]+@/u;
const punctuation = new Set(")]},.;:!?");
const queryKeys = new Set(["http.query", "query_string", "url.query"]);
const fragmentKeys = new Set(["http.fragment", "url.fragment"]);

const cleanAddress = (address: string, behavior: CollectBehavior) =>
  /^(?:data|blob):/iu.test(address)
    ? address
    : filterUrl(address, behavior).replace(
        /^(?<scheme>(?:[a-z][a-z\d+.-]*:)?\/{2,})[^/?#]*@/iu,
        "$<scheme>%filtered%@"
      );
const cleanSheet = (text: string, behavior: CollectBehavior) =>
  text.replaceAll(sheetAddress, (match, ...rest) => {
    const { double, open, plain, single }: Record<string, string | undefined> =
      rest.at(-1);
    const address = double ?? single ?? plain ?? "";
    return `${open}${match.slice(open?.length).replace(address, () => cleanAddress(address, behavior))}`;
  });
/** Whether a text is an address, or part of one, as a whole. */
const isAddress = (text: string) => {
  const start = text.search(/[?#]/u);
  return (
    start !== -1 && text.includes("=", start + 1) && !/[\s"'<>{}]/u.test(text)
  );
};
/** Where a full address starts in a token, or -1. */
const findFull = (text: string) => {
  let at = text.indexOf("://");
  while (at !== -1 && at + 3 < text.length) {
    const from = Math.max(0, at - longestScheme - 1);
    const scheme = schemeAtEnd.exec(text.slice(from, at));
    if (scheme) {
      return from + scheme.index;
    }
    at = text.indexOf("://", at + 3);
  }
  return -1;
};
/** Where an address without a scheme, but with credentials, starts in a token, or -1. */
const findBare = (text: string) => text.search(bareStart);
/** Where a path with a query or fragment starts in a token, or -1. */
const findPath = (text: string) => {
  const found = pathStart.exec(text);
  if (!found) {
    return -1;
  }
  const rest = text.slice(found.index).search(/[?#]/u);
  return rest === -1 || found.index + rest + 1 === text.length
    ? -1
    : found.index;
};
/** Punctuation after an address belongs to the sentence around it. */
const endOf = (text: string) => {
  let end = text.length;
  while (end > 0 && punctuation.has(text.charAt(end - 1))) {
    end -= 1;
  }
  const isMark = end < text.length && text.endsWith("[Filtered", end);
  return isMark ? end + 1 : end;
};
/**
 * Clean the address in a token, which always reaches to its end. The page or its
 * visitors choose this text, so each step must stay linear in its length.
 */
const cleanToken = (text: string, behavior: CollectBehavior) => {
  if (!text.includes("/")) {
    return text;
  }
  const starts = [findFull(text), findBare(text), findPath(text)].filter(
    (at) => at !== -1
  );
  if (starts.length === 0) {
    return text;
  }
  const start = Math.min(...starts);
  const end = Math.max(start, endOf(text));
  return `${text.slice(0, start)}${cleanAddress(text.slice(start, end), behavior)}${text.slice(end)}`;
};
const cleanText = (text: string, behavior: CollectBehavior) => {
  if (!/[?#@]/u.test(text) || /^data:/iu.test(text)) {
    return text;
  }
  return isAddress(text)
    ? cleanAddress(text, behavior)
    : text.replaceAll(token, (found) => cleanToken(found, behavior));
};

/** Copy the parts of a value whose text changes. The page may still use the original. */
const walk = (
  value: Detail,
  key: string,
  clean: Clean,
  open: Set<Detail>
): Detail => {
  if (isString(value)) {
    return clean(value, key);
  }
  if (isPrimitive(value) || isCallable(value)) {
    return value;
  }
  if (open.has(value)) {
    return "[Circular ~]";
  }
  open.add(value);
  let result: Detail = value;
  const toJson = member(value, "toJSON");
  if (Array.isArray(value)) {
    const items = value.map((item) => walk(item, key, clean, open));
    if (items.some((item, index) => item !== value[index])) {
      result = items;
    }
  } else if (isCallable(toJson)) {
    const json = asMethod(toJson).call(value, key);
    result = json === value ? value : walk(json, key, clean, open);
  } else if (isPlain(value)) {
    let copy: Loose | undefined;
    for (const [name, item] of Object.entries(value)) {
      // A typed attribute keeps its text one level deeper.
      const cleaned = walk(item, name === "value" ? key : name, clean, open);
      if (cleaned !== item) {
        copy ??= { ...value };
        copy[name] = cleaned;
      }
    }
    result = copy ?? value;
  }
  open.delete(value);
  return result;
};
/** Copy a value with other texts. */
export const cleanWith = <Item>(item: Item, clean: Clean): Item =>
  // SAFETY: Only text is replaced, by other text.
  walk(inspect(item), "", clean, new Set()) as Item;

/** Remove what the visitor or the site withholds from every address in a value. */
export const cleanAddresses = <Item>(
  item: Item,
  behavior: CollectBehavior
): Item =>
  cleanWith(item, (text, key) => {
    if (queryKeys.has(key)) {
      const mark = text.startsWith("?") ? "?" : "";
      const query = filterQuery(text.slice(mark.length), behavior);
      return query ? `${mark}${query}` : "";
    }
    if (fragmentKeys.has(key)) {
      return filterUrl(`#${text}`, behavior).slice(1);
    }
    return cleanText(text, behavior);
  });

const behaviorOf = (client: Client) =>
  client.getDataCollectionOptions().urlQueryParams;

/** Clean what will be written as JSON. Page objects can have getters that throw. */
const cleanPayload = <Item>(payload: Item, behavior: CollectBehavior) => {
  try {
    return inspect(cleanAddresses(payload, behavior));
  } catch {
    return cleanAddresses(normalize(inspect(payload)), behavior);
  }
};
/** The visitor chose these words, also when they contain an address. */
const keepMessage = (cleaned: Detail, original: Detail) => {
  const event: SentryEvent = objectOf(cleaned);
  const given: SentryEvent = objectOf(original);
  const { message }: Loose = objectOf(given.contexts?.feedback);
  const feedback = { ...objectOf(event.contexts?.feedback), message };
  return { ...event, contexts: { ...event.contexts, feedback } };
};

/** Clean an envelope after every callback of the page has run. */
export const cleanEnvelope = (
  [headers, items]: Envelope,
  client: Client
): Envelope => {
  const behavior = behaviorOf(client);
  const { trace } = headers;
  return [
    trace ? { ...headers, trace: cleanAddresses(trace, behavior) } : headers,
    items.map(([itemHeaders, payload]) => {
      const given = inspect(payload);
      if (isPrimitive(given) || payload instanceof Uint8Array) {
        return [itemHeaders, payload];
      }
      const cleaned = cleanPayload(payload, behavior);
      return [
        itemHeaders,
        itemHeaders.type === "feedback"
          ? keepMessage(cleaned, given)
          : objectOf(cleaned),
      ];
    }),
  ];
};

/** Attributes of the recorded page that hold an address. */
const addressAttributes = new Set([
  "action",
  "background",
  "cite",
  "data",
  "formaction",
  "href",
  "longdesc",
  "ping",
  "poster",
  "rr_src",
  "src",
  "xlink:href",
]);
/** Clean one event of a recording. Stylesheets keep everything but their addresses. */
export const cleanRecorded = <Event extends RecordedEvent>(
  event: Event,
  client: Client
): Event => {
  const behavior = behaviorOf(client);
  // Custom and plugin events carry what the page and this package reported.
  if (event.type === EventType.Custom || event.type === EventType.Plugin) {
    return cleanAddresses(event, behavior);
  }
  return cleanWith(event, (text, key) => {
    if (addressAttributes.has(key)) {
      return cleanAddress(text, behavior);
    }
    if (!/[?#@]/u.test(text)) {
      return text;
    }
    return /url\(|[{}]/iu.test(text)
      ? cleanSheet(text, behavior)
      : cleanText(text, behavior);
  });
};
