const guidReply =
  /GetElqCustomerGUID\s*\([^)]*\)\s*\{\s*return\s*["'](?<guid>[^"']*)["']/u;
const statusReply =
  /elqGetOptOutStatus\s*\([^)]*\)\s*\{\s*return\s*["']?(?<status>\d)/u;
const fieldReply =
  /(?:case\s*|==\s*)(?:"(?<double>[^"]*)"|'(?<single>[^']*)')\s*[:)]\s*\{?\s*return\s*(?:"(?<doubleValue>(?:[^"\\]|\\.)*)"|'(?<singleValue>(?:[^'\\]|\\.)*)')/gu;
const bannerReply = /(?<!function\s+)elqCreateOptInBanner\s*\(/u;
const escapes = /\\(?:x[\da-f]{2}|u[\da-f]{4}|.)/giu;
const hexEscape = /^\\[xu](?<code>[\da-f]+)$/iu;
const controls = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);

const unescapeText = (text: string) =>
  text.replaceAll(escapes, (match) => {
    const code = hexEscape.exec(match)?.groups?.code;
    const char = match.slice(1);
    return code
      ? String.fromCodePoint(Number.parseInt(code, 16))
      : (controls.get(char) ?? char);
  });

export const parseGuid = (text: string) =>
  guidReply.exec(text)?.groups?.guid || undefined;

export const parseStatus = (text: string) => {
  const status = statusReply.exec(text)?.groups?.status;
  return status === undefined ? undefined : Number(status);
};

/** Field names and values from a web data lookup reply. */
export type LookupFields = Record<string, string>;

export const parseFields = (text: string): LookupFields | undefined => {
  const fields = Array.from(text.matchAll(fieldReply), ({ groups }) => [
    groups?.double ?? groups?.single ?? "",
    unescapeText(groups?.doubleValue ?? groups?.singleValue ?? ""),
  ]);
  return fields.length ? Object.fromEntries(fields) : undefined;
};

export const requestsBanner = (text: string) => bannerReply.test(text);
