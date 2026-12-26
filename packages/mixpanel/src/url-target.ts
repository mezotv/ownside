import { isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

interface Parameter {
  key: string;
  value: string;
}
const escape = (text: string) =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const decode = (text: string) => {
  const spaced = text.replaceAll("+", " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
};
const matches = (pattern: string, text: string) => {
  try {
    return new RegExp(`^(?:${pattern})$`, "u").test(text);
  } catch {
    return false;
  }
};
export const normalPath = (path: string) => {
  const absolute = path.startsWith("/") ? path : `/${path}`;
  return absolute.length > 1 && absolute.endsWith("/")
    ? absolute.slice(0, -1)
    : absolute;
};
/** ":id" and "*" match one path segment, and "**" matches any number of them. */
const pathPattern = (path: string) =>
  path
    .split("/")
    .map((segment) =>
      /^:\w+$/u.test(segment)
        ? "[^/]+"
        : segment
            .split("**")
            .map((part) => part.split("*").map(escape).join("[^/]*"))
            .join(".*")
    )
    .join("/");

const parametersOf = (text: string): Parameter[] =>
  text
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const index = pair.indexOf("=");
      return index === -1
        ? { key: decode(pair), value: "" }
        : {
            key: decode(pair.slice(0, index)),
            value: decode(pair.slice(index + 1)),
          };
    });
const readParameters = (value: Value): Parameter[] | undefined => {
  if (!Array.isArray(value)) {
    return;
  }
  const read: Parameter[] = [];
  for (const item of value) {
    if (!isFields(item) || !isText(item.key) || !isText(item.value)) {
      return;
    }
    read.push({ key: item.key, value: item.value });
  }
  return read;
};
const isIgnored = (key: string, ignored: string[]) =>
  ignored.some((name) =>
    name.endsWith("*") ? key.startsWith(name.slice(0, -1)) : key === name
  );
/** Every expected parameter must be there, and nothing else except ignored ones. */
const matchParameters = (
  expected: Parameter[],
  actual: Parameter[],
  ignored: string[]
) => {
  const wanted = new Map(expected.map(({ key, value }) => [key, value]));
  if (wanted.size !== expected.length) {
    return false;
  }
  const found = new Set<string>();
  for (const { key, value } of actual) {
    const pattern = wanted.get(key);
    if (pattern === undefined) {
      if (isIgnored(key, ignored)) {
        continue;
      }
      return false;
    }
    const parts = pattern.split("*").map((part) => escape(decode(part)));
    if (!matches(parts.join(String.raw`[\s\S]*`), value)) {
      return false;
    }
    found.add(key);
  }
  return found.size === wanted.size;
};

interface Target {
  hash: { params: Parameter[] | null; route: string | null } | null;
  ignored: string[];
  query: Parameter[] | null;
  url: { type: "pattern" | "regex"; value: string };
}
const readHash = (value: Value): Target["hash"] | undefined => {
  if (value === null) {
    return null;
  }
  if (!isFields(value)) {
    return;
  }
  const route =
    isText(value.route) || value.route === null ? value.route : undefined;
  const params = value.params === null ? null : readParameters(value.params);
  return route === undefined || params === undefined
    ? undefined
    : { params, route };
};
const readTarget = (value: Value): Target | undefined => {
  if (!isFields(value) || value.version !== 1 || !isFields(value.url)) {
    return;
  }
  const { type, value: address } = value.url;
  if ((type !== "pattern" && type !== "regex") || !isText(address)) {
    return;
  }
  const query =
    value.query === null
      ? null
      : readParameters(isFields(value.query) ? value.query.params : undefined);
  const hash = readHash(value.hash);
  const ignored = value.ignoredParamKeys;
  if (
    query === undefined ||
    hash === undefined ||
    !Array.isArray(ignored) ||
    !ignored.every(isText)
  ) {
    return;
  }
  return { hash, ignored, query, url: { type, value: address } };
};

const trimRoute = (route: string) => {
  const bare = route.startsWith("!") ? route.slice(1) : route;
  return bare.length > 1 && bare.endsWith("/") ? bare.slice(0, -1) : bare;
};
const safeDecode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const matchRoute = (route: string, actual: string) =>
  matches(pathPattern(trimRoute(route)), trimRoute(safeDecode(actual)));
const splitHash = (hash: string) => {
  const index = hash.indexOf("?");
  if (index !== -1) {
    return { query: hash.slice(index + 1), route: hash.slice(0, index) };
  }
  return hash.includes("=")
    ? { query: hash.startsWith("!") ? hash.slice(1) : hash, route: "" }
    : { query: "", route: hash };
};
const matchHash = ({ hash, ignored }: Target, actual: string) => {
  if (!hash) {
    return true;
  }
  const { params, route } = hash;
  if (route === null && params?.length === 0) {
    return actual === "";
  }
  if (params === null) {
    return route === null || matchRoute(route, actual.split("?")[0] ?? "");
  }
  const parts = splitHash(actual);
  return (
    (route === null || matchRoute(route, parts.route)) &&
    matchParameters(params, parametersOf(parts.query), ignored)
  );
};
const matchAddress = ({ url }: Target, page: Location) => {
  const path = normalPath(page.pathname);
  if (url.type === "regex") {
    return matches(url.value, page.origin + path);
  }
  if (!/^https?:\/\//iu.test(url.value) || !URL.canParse(url.value)) {
    return false;
  }
  const target = new URL(url.value);
  return (
    target.origin === page.origin &&
    matches(pathPattern(normalPath(target.pathname)), path)
  );
};

/** Whether a visual change belongs on this page. */
export const isOnPage = (change: Fields, page = location) => {
  if (change.target !== undefined && change.target !== null) {
    const target = readTarget(change.target);
    if (!target || !/^https?:$/u.test(page.protocol)) {
      return false;
    }
    return (
      matchAddress(target, page) &&
      (!target.query ||
        matchParameters(
          target.query,
          parametersOf(page.search.slice(1)),
          target.ignored
        )) &&
      matchHash(target, page.hash.slice(1))
    );
  }
  if (!isText(change.url) || !URL.canParse(change.url, page.href)) {
    return false;
  }
  const url = new URL(change.url, page.href);
  return (
    url.origin === page.origin &&
    normalPath(url.pathname) === normalPath(page.pathname)
  );
};
export const pageKey = () => location.origin + normalPath(location.pathname);
