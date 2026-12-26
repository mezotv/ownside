const address =
  /^(?<negated>!)?(?:https?:\/*)?(?:www\.)?(?<host>[^/]+)(?<path>[^#?]*)/iu;

const normalize = (host: string, path = "") => {
  if (!path) {
    return `${host}/`;
  }
  return path.length > 1 && !/[/*]$/u.test(path)
    ? `${host}${path}/`
    : `${host}${path}`;
};
const escapeText = (text: string) =>
  text.replaceAll(/[\\^$.*+?()[\]{}|/]/gu, String.raw`\$&`);
const matches = (page: string, rule: string) => {
  if (!rule.includes("*")) {
    return page === rule;
  }
  const source = rule
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((text) => escapeText(text))
        .join("[^/]*")
    )
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(page);
};

/**
 * Compare an address with page rules. One star matches a path segment, two match
 * anything, and a leading exclamation mark excludes the pages it matches.
 */
export const matchesPage = (
  url: string,
  rules: readonly string[],
  domain: string
) => {
  const parsed = address.exec(url)?.groups;
  const page = normalize(parsed?.host ?? "", parsed?.path);
  const allowed: string[] = [];
  const excluded: string[] = [];
  for (const raw of rules) {
    const rule = raw.trim();
    if (!rule) {
      continue;
    }
    const negated = rule.startsWith("!");
    const text = negated ? rule.slice(1) : rule;
    const parts = text.startsWith("/") ? undefined : address.exec(text)?.groups;
    // The original never completes an excluded path with the site's domain.
    const host = parts?.host ?? (negated ? "" : domain);
    const target = normalize(host, parts ? parts.path : text);
    if (negated) {
      excluded.push(target);
    } else {
      allowed.push(target);
    }
  }
  if (excluded.some((rule) => matches(page, rule))) {
    return false;
  }
  return allowed.length
    ? allowed.some((rule) => matches(page, rule))
    : excluded.length > 0;
};
