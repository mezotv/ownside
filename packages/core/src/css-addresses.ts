/** Comments, quotes, brackets, ends of statements and names with an opening bracket. */
const mark =
  /\/\*|["'();{}]|@?(?:[-\w\u{80}-\u{10FFFF}]+|\\(?:[\da-f]{1,6}[\t\n\f\r ]?|[^\n\f\r]))+\(?/giu;
const escapedCode = /[\da-f]{1,6}(?:\r\n|[\t\n\f\r ])?/iuy;
const escapedLine = /\r\n|[\n\f\r]/uy;
const space = /[\t\n\f\r ]*/uy;
/** A quoted text directly inside of these is an address. */
const holders = new Set([
  "-webkit-image-set",
  "image",
  "image-set",
  "src",
  "url",
]);

const readCode = (code: string) => {
  const point = Number.parseInt(code, 16);
  return point === 0 || point > 0x10_ff_ff
    ? "\u{FFFD}"
    : String.fromCodePoint(point);
};
const matchAt = (pattern: RegExp, text: string, from: number) => {
  pattern.lastIndex = from;
  return pattern.exec(text)?.[0];
};
/** Pages can have styles with millions of escapes, so this makes no call for each of them. */
const unescape = (text: string) => {
  let slash = text.indexOf("\\");
  if (slash === -1) {
    return text;
  }
  let at = 0;
  let result = "";
  // A backslash at the very end escapes nothing and stays.
  while (slash !== -1 && slash < text.length - 1) {
    result += text.slice(at, slash);
    at = slash + 1;
    const code = matchAt(escapedCode, text, at);
    if (code === undefined) {
      const line = matchAt(escapedLine, text, at);
      at += line?.length ?? 0;
      // The character after a backslash stays, also if it is a backslash.
      slash = text.indexOf("\\", line === undefined ? at + 1 : at);
    } else {
      result += readCode(code);
      at += code.length;
      slash = text.indexOf("\\", at);
    }
  }
  return result + text.slice(at);
};
/** The longest name that matters here, with each character written as the longest escape. */
const longestName = "-webkit-image-set".length * String.raw`\00002d `.length;
/** Read a name to compare it. Longer names are none of those that matter. */
const readName = (text: string) =>
  text.length > longestName ? "" : unescape(text).toLowerCase();
const quote = (address: string) =>
  `"${address.replaceAll(/["\\]/gu, String.raw`\$&`).replaceAll(/[\n\f\r]/gu, "")}"`;

/** Where a text ends that starts here: at one of these characters without a backslash. */
const endOf = (css: string, from: number, ends: RegExp) => {
  ends.lastIndex = from;
  for (let found = ends.exec(css); found; found = ends.exec(css)) {
    if (found[0] !== "\\") {
      return found.index;
    }
    ends.lastIndex =
      found.index + (css.startsWith("\r\n", found.index + 1) ? 3 : 2);
  }
  return css.length;
};
const quotedEnds = new Map([
  ['"', /["\\\n\f\r]/gu],
  ["'", /['\\\n\f\r]/gu],
]);
const bareEnd = /[)\\]/gu;

/**
 * Replace the addresses in a stylesheet, a rule, a style attribute or a value. The callback
 * gets each address without its quotes and escapes. An address for which it returns undefined
 * stays as written. Comments are emptied, because they can repeat an address.
 */
export const replaceCssAddresses = (
  css: string,
  replace: (address: string) => string | undefined
) => {
  const parents: string[] = [];
  let at = 0;
  let isImport = false;
  let result = "";
  const put = (from: number, to: number, text: string) => {
    result += css.slice(at, from) + text;
    at = to;
    mark.lastIndex = to;
  };
  const putAddress = (from: number, to: number, written: string) => {
    const address = replace(unescape(written).trim());
    put(from, to, address === undefined ? css.slice(from, to) : quote(address));
  };
  mark.lastIndex = 0;
  for (let found = mark.exec(css); found; found = mark.exec(css)) {
    const [text] = found;
    const next = found.index + text.length;
    const quoted = quotedEnds.get(text);
    if (text === "/*") {
      const end = css.indexOf("*/", next);
      put(found.index, end === -1 ? css.length : end + 2, "/**/");
    } else if (quoted) {
      const end = endOf(css, next, quoted);
      const after = css[end] === text ? end + 1 : end;
      if (isImport || holders.has(parents.at(-1) ?? "")) {
        putAddress(found.index, after, css.slice(next, end));
      } else {
        mark.lastIndex = after;
      }
      isImport = false;
    } else if (text === ")") {
      parents.pop();
    } else if (text.endsWith("(")) {
      const name = readName(text.slice(0, -1));
      isImport = false;
      space.lastIndex = next;
      const from = next + (space.exec(css)?.[0].length ?? 0);
      if (name === "url" && !quotedEnds.has(css[from] ?? "")) {
        const end = endOf(css, from, bareEnd);
        putAddress(from, end, css.slice(from, end));
        mark.lastIndex = end + 1;
      } else {
        parents.push(name);
      }
    } else {
      isImport = readName(text) === "@import";
    }
  }
  return result + css.slice(at);
};
