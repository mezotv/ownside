import { textOf } from "@ownside/core/values";

const address = /https?:\/\/[^\s)]+/gu;
const position = /:\d+:\d+$/u;
const email = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu;
const signedToken = /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/gu;
const credential =
  /\b(?<name>password|secret|token|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]+/giu;
const privateName =
  /password|secret|token|authorization|cookie|email|api.?key/iu;

const tagLimit = 20;

const withoutQuery = (match: string) => {
  const suffix = position.exec(match)?.[0] ?? "";
  const url = suffix ? match.slice(0, -suffix.length) : match;
  if (!URL.canParse(url)) {
    return "[url]";
  }
  const { origin, pathname } = new URL(url);
  return `${origin}${pathname}${suffix}`;
};

/** Shorten text and remove query strings, addresses and credentials from it. */
export const scrub = (text: string, limit = 2000) =>
  text
    .replaceAll("\0", "")
    .slice(0, limit)
    .replaceAll(address, withoutQuery)
    .replaceAll(email, "[email]")
    .replaceAll(signedToken, "[token]")
    .replaceAll(credential, "$<name>=[redacted]")
    .slice(0, limit);

export const scrubPath = (target: string) =>
  URL.canParse(target, "https://localhost")
    ? scrub(new URL(target, "https://localhost").pathname, 500)
    : "/";

export const scrubTags = (
  tags: Record<string, string | number | boolean> = {}
) =>
  Object.fromEntries(
    Object.entries(tags)
      .slice(0, tagLimit)
      .filter(([name]) => !privateName.test(name))
      .map(([name, value]) => [scrub(name, 50), scrub(String(value), 200)])
  );

export const scrubField = (
  value: Parameters<typeof textOf>[0],
  limit: number
) => scrub(textOf(value) ?? "", limit);
