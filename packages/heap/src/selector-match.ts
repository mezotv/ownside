const compoundPattern =
  /^(?<tag>[^#.[].*?)?(?<id>#.+?)?(?<classes>(?:\..+?)*)(?<attributes>(?:\[.*?\])*)$/u;
interface Compound {
  attributes: string[];
  classes: string[];
  id: string | undefined;
  tag: string | undefined;
}

/** Split text at characters that are not between square brackets. */
const splitOutside = (text: string, isSeparator: (item: string) => boolean) => {
  const parts = [""];
  let depth = 0;
  for (const character of text) {
    if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
    }
    if (depth === 0 && isSeparator(character)) {
      parts.push("");
    } else {
      parts[parts.length - 1] += character;
    }
  }
  return parts.map((part) => part.trim()).filter(Boolean);
};
const operators = new Map<string | undefined, (value: string) => string>([
  ["^", (value) => `${value}*`],
  ["$", (value) => `*${value}`],
  ["*", (value) => `*${value}*`],
]);
/** Write every kind of attribute selector as `[name=pattern]`. */
const attributePattern = (text: string) => {
  const parts =
    /^\[(?<name>[^=^$*\]]+)(?:(?<operator>[\^$*])?=(?<value>.*))?\]$/u.exec(
      text.replaceAll('"', "")
    )?.groups;
  if (!parts) {
    return text;
  }
  const { name, operator, value } = parts;
  if (value === undefined) {
    return `[${name}=*]`;
  }
  return `[${name}=${operators.get(operator)?.(value) ?? (value || "*")}]`;
};
const compound = (text: string): Compound => {
  const groups = compoundPattern.exec(text)?.groups;
  return {
    attributes: (groups?.attributes ?? "")
      .split("[")
      .filter(Boolean)
      .map((part) => attributePattern(`[${part}`)),
    classes: (groups?.classes ?? "").split(".").filter(Boolean),
    id: groups?.id,
    tag: groups?.tag,
  };
};
const parsed = new Map<string, Compound[]>();
const remembered = (key: string, parse: () => string[]) => {
  const known = parsed.get(key);
  if (known) {
    return known;
  }
  if (parsed.size > 10_000) {
    parsed.clear();
  }
  const compounds = parse().map(compound);
  parsed.set(key, compounds);
  return compounds;
};

const escaped = (text: string) =>
  text.replaceAll(/[\\^$.+?()[\]{}|/]/gu, String.raw`\$&`);
/** Compare text with a pattern in which `*` stands for any characters. */
export const matchesText = (pattern: string, text: string | undefined) =>
  text !== undefined && pattern.includes("*")
    ? new RegExp(`^${escaped(pattern).replaceAll("*", ".*")}$`, "su").test(text)
    : pattern === text;
const matchesAll = (patterns: readonly string[], texts: readonly string[]) =>
  patterns.every((pattern) => texts.some((text) => matchesText(pattern, text)));
const matchesPart = (wanted: Compound, found: Compound) =>
  (!wanted.tag || matchesText(wanted.tag, found.tag)) &&
  (!wanted.id || matchesText(wanted.id, found.id)) &&
  matchesAll(wanted.classes, found.classes) &&
  matchesAll(wanted.attributes, found.attributes);

const matchesOne = (selector: string, hierarchy: string) => {
  const text = selector.replace("**", "*").trim();
  if (text === "*") {
    return /.*@.*;.*/u.test(hierarchy);
  }
  const wanted = remembered(text, () =>
    splitOutside(text, (character) => /\s/u.test(character))
  );
  const found = remembered(`|${hierarchy}`, () =>
    hierarchy
      .split("|")
      .map((part) => part.split(";").join("").slice(1))
      .filter(Boolean)
  );
  let position = 0;
  for (const part of found) {
    const next = wanted[position];
    if (next && matchesPart(next, part)) {
      position += 1;
    }
  }
  return wanted.length > 0 && position === wanted.length;
};
/** Test a selector against Heap's text form of an element and its ancestors. */
export const matchesHierarchy = (selector: string, hierarchy: string) =>
  hierarchy !== "" &&
  splitOutside(selector, (character) => character === ",").some((part) =>
    matchesOne(part, hierarchy)
  );
