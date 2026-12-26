import { decodeNames } from "./parameter-names.js";
import type { UrlParts, UrlRule } from "./settings.js";

export const blocked = "--blocked--";
type Range = [start: number, end: number];

const partNames = ["hash", "host", "path", "query", "queryParam"] as const;
type Patterns = Record<(typeof partNames)[number], RegExp[]>;
interface CompiledRule {
  conditions: Patterns[] | undefined;
  exclude: Patterns;
}

const compile = (expression: string): RegExp[] => {
  try {
    // Accounts write these expressions for browsers without Unicode mode.
    // oxlint-disable-next-line require-unicode-regexp -- Unicode mode rejects some of them.
    return [new RegExp(expression, "gi")];
  } catch {
    return [];
  }
};
const compileParts = (parts: UrlParts, together: boolean): Patterns => {
  const patterns = (expressions: string[]) =>
    together && expressions.length > 0
      ? compile(expressions.join("|"))
      : expressions.flatMap(compile);
  return {
    hash: patterns(parts.hash),
    host: patterns(parts.host),
    path: patterns(parts.path),
    query: patterns(parts.query),
    queryParam: patterns(parts.queryParam),
  };
};

/** Every second group of an expression names text to remove. Without groups all of it goes. */
const groupRanges = (match: RegExpExecArray, inParameter: boolean) => {
  const ranges: Range[] = [];
  let position = match.index;
  for (let index = 1; index < match.length; index += 1) {
    const group = match[index] ?? "";
    if (index % 2 === 0) {
      const before = match[index - 1] ?? "";
      const equals = before.indexOf("=");
      // A greedy expression can keep the start of a value that itself contains "=".
      const start =
        inParameter && equals !== -1 && before.includes("=", equals + 1)
          ? position - before.length + equals + 1
          : position;
      if (group || start !== position) {
        ranges.push([start, position + group.length]);
      }
    }
    position += group.length;
  }
  return ranges;
};

const findRanges = (pattern: RegExp, text: string, inParameter: boolean) => {
  const ranges: Range[] = [];
  for (const match of text.matchAll(pattern)) {
    if (match[0] === "") {
      // An expression that matches nothing would match everywhere. Remove everything.
      return [[0, text.length] satisfies Range];
    }
    if (match.length === 1) {
      ranges.push([match.index, match.index + match[0].length]);
    } else {
      for (const range of groupRanges(match, inParameter)) {
        ranges.push(range);
      }
    }
  }
  return ranges;
};

const removeMatches = (
  patterns: RegExp[],
  text: string,
  part?: "query" | "queryParam"
) => {
  const find = (searched: string) =>
    patterns.flatMap((pattern) =>
      findRanges(pattern, searched, part === "queryParam")
    );
  const names =
    part && patterns.length > 0 && text ? decodeNames(text) : undefined;
  const ranges = text
    ? [
        ...find(text),
        ...(names ? find(names.text).map(names.original) : []),
      ].toSorted(([left], [right]) => left - right)
    : [];
  let cleaned = "";
  let position = 0;
  for (const [start, end] of ranges) {
    if (start >= position) {
      cleaned += text.slice(position, start) + blocked;
    }
    position = Math.max(position, end);
  }
  return cleaned + text.slice(position);
};

const parametersOf = (search: string) =>
  search.replace(/^\?/u, "").split(/[?&]/u);
const matches = (patterns: RegExp[], text: string) =>
  patterns.length === 0 ||
  !text ||
  patterns.every((pattern) => text.search(pattern) !== -1);

/** An escaped name counts as well, because the server reads it like the plain one. */
const matchesNames = (patterns: RegExp[], text: string) =>
  matches(patterns, text) || matches(patterns, decodeNames(text)?.text ?? text);

const applies = ({ conditions }: CompiledRule, url: URL) =>
  !conditions ||
  conditions.some(
    ({ hash, host, path, query, queryParam }) =>
      matches(hash, url.hash) &&
      matches(host, url.host) &&
      matches(path, url.pathname) &&
      (queryParam.length === 0 ||
        !url.search ||
        parametersOf(url.search).some((parameter) =>
          matchesNames(queryParam, parameter)
        )) &&
      matchesNames(query, url.search)
  );

export type UrlScrubber = (address: string) => string;

/** Remove what the rules of the account name from an address. */
export const urlScrubber = (
  rules: UrlRule[],
  maximumLength: number,
  base: () => string
): UrlScrubber => {
  const compiled = rules.map(({ conditions, exclude }) => ({
    conditions: conditions?.map((parts) => compileParts(parts, true)),
    exclude: compileParts(exclude, false),
  }));
  return (address) => {
    if (/^data:/iu.test(address)) {
      return address;
    }
    let url: URL;
    try {
      url = new URL(address, base());
    } catch {
      return address.slice(0, maximumLength);
    }
    url.username = "";
    url.password = "";
    const active = compiled.filter((rule) => applies(rule, url));
    const patterns = (name: (typeof partNames)[number]) =>
      active.flatMap(({ exclude }) => exclude[name]);
    const host = removeMatches(patterns("host"), url.host);
    if (host !== url.host) {
      const { port } = url;
      url.host = host;
      if (port && !host.endsWith(port)) {
        url.port = "";
      }
    }
    const path = removeMatches(patterns("path"), url.pathname);
    if (path !== url.pathname) {
      url.pathname = path;
    }
    if (url.hash) {
      url.hash = removeMatches(patterns("hash"), url.hash);
    }
    if (url.search) {
      const parameters = url.search
        .split("?")
        .map((part) =>
          part
            .split("&")
            .map((parameter) =>
              removeMatches(patterns("queryParam"), parameter, "queryParam")
            )
            .join("&")
        )
        .join("?");
      url.search = removeMatches(patterns("query"), parameters, "query");
    }
    return url.href.slice(0, maximumLength);
  };
};
