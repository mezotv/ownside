import { memberOf } from "@ownside/core/forms";

import type { XPixelEvent } from "./parameters.js";

const maxDepth = 12;
const whitespace = /\s+/gu;
const tagPrefix = /^(?:og|twitter|product|article|book|profile|music|video):/u;
const sensitiveType =
  /^(?:BankAccount|ContactPoint|CreditCard|DepositAccount|Drug|Invoice|LoanOrCredit|Order|OrderItem|ParcelDelivery|Patient|PaymentCard|PaymentMethod|Person|PostalAddress)$|^Medical|Reservation/u;
const excludedKey =
  /^(?:email|telephone|faxnumber|__proto__|constructor|prototype)$/iu;
const typeDivider = /[/#:]/u;
const media = new Set([
  "audio",
  "embed",
  "iframe",
  "img",
  "source",
  "track",
  "video",
]);
const links = new Set(["a", "area", "link"]);
const clean = (value: string | null, limit = 500) =>
  (value ?? "").replaceAll(whitespace, " ").trim().slice(0, limit);
const byteSize = (text: string) => new TextEncoder().encode(text).length;
const shortType = (value: string) =>
  value.trim().split(typeDivider).at(-1) ?? "";
interface StructuredItem {
  [key: string]: Structured;
}
type Structured =
  | string
  | number
  | boolean
  | null
  | Structured[]
  | StructuredItem;
const isString = (value: Structured): value is string =>
  value !== null && !(value instanceof Object) && String(value) === value;
const isPrimitive = (value: Structured): value is number | boolean =>
  Number.isFinite(value) || value === true || value === false;
const isItem = (value: Structured): value is StructuredItem =>
  value instanceof Object && !Array.isArray(value);
const allowedType = (value: Structured) => {
  const names = Array.isArray(value) ? value : [value];
  return !names.some(
    (name) => isString(name) && sensitiveType.test(shortType(name))
  );
};

export const redactStructured = (value: Structured, depth = 0): Structured => {
  if (depth > maxDepth || value === null) {
    return null;
  }
  if (isString(value)) {
    return clean(value) || null;
  }
  if (isPrimitive(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    const items = value
      .slice(0, 50)
      .map((item) => redactStructured(item, depth + 1))
      .filter((item) => item !== null);
    return items.length ? items : null;
  }
  const type = value["@type"] ?? null;
  if (!allowedType(type)) {
    const name = redactStructured(type, depth + 1);
    return name ? { "@type": name } : null;
  }
  const fields: StructuredItem = {};
  for (const [key, item] of Object.entries(value)) {
    if (excludedKey.test(key)) {
      continue;
    }
    const child = redactStructured(item, depth + 1);
    if (child !== null) {
      fields[key] = child;
    }
  }
  return Object.keys(fields).length ? fields : null;
};

const lineBreak = /[\r\n\t]+/gu;
const openWrapper = /^(?:\/\/\s*)?<!(?:--|\[CDATA\[)/u;
const closeWrapper = /(?:\/\/\s*)?(?:-->|\]\]>)$/u;
// Consume escapes even outside strings so an unterminated string's escaped
// quotes cannot each start another scan of the remaining text.
const quotedOrComma = /\\.|"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/gu;

// Accept comment/CDATA wrappers and trailing commas seen in embedded schema
// blocks. Parsing never evaluates script and valid JSON strings stay intact.
export const parseJsonLd = (raw: string): Structured => {
  const text = raw
    .replaceAll(lineBreak, " ")
    .trim()
    .replace(openWrapper, "")
    .replace(closeWrapper, "")
    .trim();
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(
        text.replaceAll(quotedOrComma, (token) => (token === "," ? "" : token))
      );
    } catch {
      return null;
    }
  }
};
const jsonLd = (doc: Document) => {
  const result: Structured[] = [];
  let size = 2;
  for (const script of [
    ...doc.querySelectorAll('script[type*="ld+json"]'),
  ].slice(0, 20)) {
    const parsed = parseJsonLd(script.textContent ?? "");
    const items = Array.isArray(parsed) ? parsed.flat(maxDepth) : [parsed];
    for (const item of items) {
      const graph =
        isItem(item) && Array.isArray(item["@graph"]) ? item["@graph"] : [item];
      for (const node of graph) {
        if (!isItem(node)) {
          continue;
        }
        const record = redactStructured(node);
        if (record === null) {
          continue;
        }
        const cost = byteSize(JSON.stringify(record)) + 1;
        if (size + cost <= 16_000) {
          size += cost;
          result.push(record);
        }
      }
    }
  }
  return result;
};
const fieldText = (node: Element) => {
  const tag = memberOf(node, "localName");
  if (memberOf(node, "hasAttribute").call(node, "content")) {
    return clean(memberOf(node, "getAttribute").call(node, "content"));
  }
  if (media.has(tag) || links.has(tag)) {
    const url = memberOf(node, "getAttribute").call(
      node,
      media.has(tag) ? "src" : "href"
    );
    try {
      return url
        ? clean(new URL(url, memberOf(node, "baseURI")).href, 2048)
        : "";
    } catch {
      return "";
    }
  }
  if (tag === "object") {
    return clean(memberOf(node, "getAttribute").call(node, "data"), 2048);
  }
  if (tag === "data" || tag === "meter") {
    return clean(memberOf(node, "getAttribute").call(node, "value"));
  }
  return clean(
    memberOf(node, "getAttribute").call(node, "datetime") ??
      memberOf(node, "textContent")
  );
};
const microItem = (
  scope: Element,
  budget: { remaining: number },
  depth: number
): StructuredItem => {
  const types = (memberOf(scope, "getAttribute").call(scope, "itemtype") ?? "")
    .trim()
    .split(whitespace);
  const type = shortType(types[0] ?? "");
  if (!allowedType(types)) {
    return { type };
  }
  const properties: StructuredItem = {};
  for (const child of memberOf(scope, "querySelectorAll").call(
    scope,
    "[itemprop]"
  )) {
    budget.remaining -= 1;
    if (budget.remaining < 0) {
      break;
    }
    const parent = memberOf(child, "parentElement");
    if (
      !parent ||
      memberOf(parent, "closest").call(parent, "[itemscope]") !== scope
    ) {
      continue;
    }
    if (
      depth >= 4 &&
      memberOf(child, "hasAttribute").call(child, "itemscope")
    ) {
      continue;
    }
    const value = memberOf(child, "hasAttribute").call(child, "itemscope")
      ? microItem(child, budget, depth + 1)
      : fieldText(child);
    if (!value) {
      continue;
    }
    for (const key of (
      memberOf(child, "getAttribute").call(child, "itemprop") ?? ""
    ).split(whitespace)) {
      if (!key || excludedKey.test(key)) {
        continue;
      }
      properties[key] ??= [];
      const values = properties[key];
      if (Array.isArray(values) && values.length < 20) {
        values.push(value);
      }
    }
  }
  return Object.keys(properties).length > 0 ? { properties, type } : { type };
};
const microdata = (doc: Document) => {
  const budget = { remaining: 2000 };
  let size = 2;
  const result: StructuredItem[] = [];
  for (const scope of doc.querySelectorAll("[itemscope]:not([itemprop])")) {
    if (result.length >= 20 || budget.remaining < 0) {
      break;
    }
    const item = microItem(scope, budget, 0);
    const cost = byteSize(JSON.stringify(item)) + 1;
    if (size + cost <= 8000 && (item.type || item.properties)) {
      result.push(item);
      size += cost;
    }
  }
  return result;
};

const metaFields = (doc: Document) => {
  const meta: StructuredItem = {};
  let description = "";
  let keywords = "";
  let size = 2;
  for (const element of [...doc.querySelectorAll("meta")].slice(0, 300)) {
    const name = (element.getAttribute("property") || element.name)
      .trim()
      .toLowerCase();
    const value = clean(element.content);
    if (!value) {
      continue;
    }
    if (name === "description") {
      description ||= value;
    }
    if (name === "keywords") {
      keywords ||= value;
    }
    if (!tagPrefix.test(name)) {
      continue;
    }
    const prior = meta[name];
    if (Array.isArray(prior) && prior.length >= 20) {
      continue;
    }
    const cost =
      byteSize(JSON.stringify(name)) + byteSize(JSON.stringify(value)) + 2;
    if (size + cost > 8000) {
      continue;
    }
    if (prior === undefined) {
      meta[name] = value;
    } else if (Array.isArray(prior)) {
      prior.push(value);
    } else {
      meta[name] = [prior, value];
    }
    size += cost;
  }
  return { description, keywords, meta };
};

const metadataBody = (
  doc: Document,
  id: string,
  url: string,
  version: string
) => {
  const body = {
    ...metaFields(doc),
    json_ld: jsonLd(doc),
    lang: clean(doc.documentElement.lang, 35),
    microdata: microdata(doc),
    title: clean(doc.title),
    txn_id: id,
    url,
    version,
  };
  for (const omit of ["microdata", "json_ld", "meta"] as const) {
    const text = JSON.stringify(body);
    if (byteSize(text) <= 32_000) {
      return text;
    }
    if (omit === "meta") {
      body.meta = {};
    } else {
      body[omit] = [];
    }
  }
  const text = JSON.stringify(body);
  return byteSize(text) <= 32_000 ? text : undefined;
};

export const metadataReporter = (
  win: Window,
  signal: AbortSignal,
  allowed: (id: string) => boolean
) => {
  const sent = new Set<string>();
  const pageUrl = () => win.location.href.split("#").at(0);
  const initial = pageUrl();
  const doc = win.document;
  let elapsed = 0;
  let since = doc.hidden ? undefined : Date.now();
  const visibleMs = () =>
    elapsed + (since === undefined ? 0 : Date.now() - since);
  const schedule = (run: () => void, threshold: number) => {
    let timer: number | undefined;
    const resume = () => {
      win.clearTimeout(timer);
      if (doc.hidden || signal.aborted) {
        return;
      }
      timer = win.setTimeout(
        () => {
          doc.removeEventListener("visibilitychange", resume);
          if (doc.readyState === "complete") {
            run();
          } else {
            win.addEventListener("load", run, { once: true, signal });
          }
        },
        Math.max(0, threshold - visibleMs())
      );
    };
    doc.addEventListener("visibilitychange", resume, { signal });
    signal.addEventListener("abort", () => win.clearTimeout(timer), {
      once: true,
    });
    resume();
  };
  doc.addEventListener(
    "visibilitychange",
    () => {
      elapsed = visibleMs();
      since = doc.hidden ? undefined : Date.now();
    },
    { signal }
  );
  return (element: HTMLImageElement, params: XPixelEvent, host: string) => {
    const url = String(params.tw_document_href);
    const page = url.split("#").at(0);
    const id = String(params.txn_id);
    if (
      !page ||
      page !== pageUrl() ||
      !allowed(id) ||
      params.restricted_data_use?.toLowerCase() === "restrict_optimization"
    ) {
      return;
    }
    const send = async () => {
      if (signal.aborted || page !== pageUrl() || !allowed(id)) {
        return;
      }
      try {
        const body = metadataBody(doc, id, url, String(params.version));
        if (body) {
          await win.fetch(`https://${host}/i/page_metadata`, {
            body,
            credentials: "omit",
            keepalive: true,
            method: "POST",
            mode: "no-cors",
            signal,
          });
        }
      } catch {
        /* A missing report must not interrupt navigation. */
      }
    };
    element.addEventListener(
      "load",
      () => {
        if (
          element.naturalWidth !== 2 ||
          element.naturalHeight !== 1 ||
          !allowed(id) ||
          pageUrl() !== page ||
          sent.size >= 10 ||
          sent.has(page)
        ) {
          return;
        }
        sent.add(page);
        schedule(send, page === initial ? 10_000 : visibleMs() + 10_000);
      },
      { once: true, signal }
    );
  };
};
