const wildcard = /(?<token>\/\*\*\/|\*\*|\*)/u;
const wildcards = new Map([
  ["/**/", "/(?:.+/)?"],
  ["**", ".*"],
  ["*", "[^/]+"],
]);
const escapeText = (text: string) =>
  text.replaceAll(/[.+?^${}()|[\]\\]/gu, String.raw`\$&`);

const compile = (pattern: string) => {
  if (pattern.startsWith("re:")) {
    const source = pattern.slice(3);
    if (!source) {
      throw new Error("Empty regex pattern");
    }
    // Patterns come from the site's own settings and use JavaScript syntax without flags.
    // oxlint-disable-next-line require-unicode-regexp
    return new RegExp(source);
  }
  const parts = pattern
    .split(wildcard)
    .map((part) => wildcards.get(part) ?? escapeText(part));
  return new RegExp(`^${parts.join("")}$`, "u");
};

/**
 * Find the first pattern that matches a path. `*` stands for one segment and `**`
 * for any number of them. A pattern that starts with `re:` is a regular expression.
 */
export const pathMatcher = (patterns: readonly string[] = []) => {
  const rules = patterns.map((pattern) => {
    try {
      return { expression: compile(pattern), pattern };
    } catch (error) {
      throw new TypeError(`Invalid path pattern: ${pattern}`, { cause: error });
    }
  });
  return (path: string) =>
    rules.find(({ expression }) => expression.test(path))?.pattern;
};
