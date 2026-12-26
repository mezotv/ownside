import { isFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { BodyRule } from "./options.js";

/** Headers that describe a message without saying anything about the visitor. */
export const safeHeaders = [
  "access-control-allow-origin access-control-allow-credentials",
  "access-control-expose-headers access-control-max-age",
  "access-control-allow-methods access-control-allow-headers accept-patch",
  "accept-ranges age allow alt-svc cache-control connection",
  "content-disposition content-encoding content-language content-length",
  "content-location content-md5 content-range content-type date delta-base",
  "etag expires im last-modified link location permanent p3p pragma",
  "proxy-authenticate public-key-pins retry-after server status",
  "strict-transport-security trailer transfer-encoding tk upgrade vary via",
  "warning www-authenticate x-b3-traceid x-frame-options",
].flatMap((line) => line.split(" "));
const secretHeaders = new Set(["authorization", "cookie", "set-cookie"]);
const maximumFormEntries = 100;

export type Headers = Record<string, string>;
export type Body = BodyInit | null | undefined;

export const selectHeaders = (headers: Headers, allowed: readonly string[]) => {
  const names = new Set(allowed.map((name) => name.toLowerCase()));
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.toLowerCase();
      return names.has(lower) && !secretHeaders.has(lower);
    })
  );
};

const byteLength = (text: string) => new TextEncoder().encode(text).length;
const isPlainText = (body: Body): body is string => String(body) === body;
const formSize = (form: FormData) => {
  let size = 0;
  let count = 0;
  for (const [name, value] of form.entries()) {
    size += name.length;
    size += value instanceof Blob ? value.size : byteLength(value);
    count += 1;
    if (count >= maximumFormEntries) {
      return;
    }
  }
  return size;
};
export const bodySize = (body: Body) => {
  if (isPlainText(body)) {
    return byteLength(body);
  }
  if (body instanceof Blob) {
    return body.size;
  }
  if (body instanceof URLSearchParams) {
    return byteLength(body.toString());
  }
  if (body instanceof FormData) {
    return formSize(body);
  }
  return body instanceof ArrayBuffer || ArrayBuffer.isView(body)
    ? body.byteLength
    : undefined;
};
export const bodyText = (body: Body) => (isPlainText(body) ? body : null);

const readPointer = (pointer: string) =>
  pointer
    .replace(/^\//u, "")
    .split("/")
    .map((part) => part.replaceAll("~0", "~").replaceAll("~1", "/"));
const isMatch = (path: string[], pattern: string[]): boolean => {
  const [part, ...rest] = pattern;
  if (part === undefined) {
    return path.length === 0;
  }
  if (part === "**") {
    return (
      isMatch(path, rest) ||
      (path.length > 0 && isMatch(path.slice(1), pattern))
    );
  }
  return (
    path.length > 0 &&
    (part === "*" || part === path[0]) &&
    isMatch(path.slice(1), rest)
  );
};
const prune = (
  value: Value,
  path: string[],
  isKept: (path: string[]) => boolean
): Value => {
  if (Array.isArray(value)) {
    // A removed item leaves a hole, which JSON writes as null.
    const items = value.map((item, index) =>
      prune(item, [...path, String(index)], isKept)
    );
    return items.some((item) => item !== undefined) ? items : undefined;
  }
  if (isFields(value)) {
    const entries = Object.entries(value)
      .map(([name, item]): [string, Value] => [
        name,
        prune(item, [...path, name], isKept),
      ])
      .filter(([, item]) => item !== undefined);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }
  return isKept(path) ? value : undefined;
};

/** Keep the parts of a JSON body that a rule names. Nothing is kept without an allowlist. */
export const selectJson = (
  text: string | null,
  { allowlist = [], blocklist, excludelist }: BodyRule
): Value => {
  const parsed = parseValue(text);
  if (allowlist.length === 0 || !(isFields(parsed) || Array.isArray(parsed))) {
    return;
  }
  const allowed = allowlist.map(readPointer);
  const refused = (excludelist ?? blocklist ?? []).map(readPointer);
  const empty: Fields | Value[] = Array.isArray(parsed) ? [] : {};
  return (
    prune(
      parsed,
      [],
      (path) =>
        allowed.some((pattern) => isMatch(path, pattern)) &&
        !refused.some((pattern) => isMatch(path, pattern))
    ) ?? empty
  );
};
