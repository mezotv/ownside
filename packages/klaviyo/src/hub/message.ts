import type { Fields } from "@ownside/core/values";

/** The end of the group that opens at the given place. */
const endOf = (text: string, start: number) => {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === "{") {
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return text.length;
};

/** The choices of a plural or select, such as "one {...} other {...}". */
const readChoices = (text: string) => {
  const choices = new Map<string, string>();
  let rest = text;
  for (;;) {
    const start = rest.indexOf("{");
    if (start === -1) {
      return choices;
    }
    const end = endOf(rest, start);
    choices.set(rest.slice(0, start).trim(), rest.slice(start + 1, end));
    rest = rest.slice(end + 1);
  }
};

const choose = (
  [name = "", kind = "", rest = ""]: string[],
  values: Fields,
  locale: string
) => {
  const value = values[name.trim()];
  if (!kind) {
    return { count: undefined, text: undefined, value };
  }
  const choices = readChoices(rest);
  if (kind.trim() === "plural") {
    const count = Number(value);
    const rule = new Intl.PluralRules(locale).select(count);
    return {
      count,
      text:
        choices.get(`=${count}`) ?? choices.get(rule) ?? choices.get("other"),
      value,
    };
  }
  return {
    count: undefined,
    text: choices.get(String(value)) ?? choices.get("other"),
    value,
  };
};

/** Split "name, plural, rest" at the first two commas. */
const splitGroup = (group: string) => {
  const [name = "", kind = ""] = group.split(",", 2);
  return kind
    ? [name, kind, group.slice(name.length + kind.length + 2)]
    : [name];
};

/** Fill a text with values. It can hold plurals and choices, as ICU describes them. */
export const formatMessage = (
  text: string,
  values: Fields,
  locale: string,
  counted?: number
): string => {
  const start = text.search(/[{#]/u);
  if (start === -1) {
    return text;
  }
  const before = text.slice(0, start);
  if (text[start] === "#") {
    const shown =
      counted === undefined
        ? "#"
        : new Intl.NumberFormat(locale).format(counted);
    return (
      before +
      shown +
      formatMessage(text.slice(start + 1), values, locale, counted)
    );
  }
  const end = endOf(text, start);
  const {
    count,
    text: chosen,
    value,
  } = choose(splitGroup(text.slice(start + 1, end)), values, locale);
  const filled =
    chosen === undefined
      ? String(value ?? "")
      : formatMessage(chosen, values, locale, count ?? counted);
  return (
    before +
    filled +
    formatMessage(text.slice(end + 1), values, locale, counted)
  );
};

/** The parts of a text with marks such as "<PrivacyLink>...</PrivacyLink>". */
export const splitMarks = (text: string) =>
  text
    .split(/(?<mark><(?<name>\w+)>.*?<\/\k<name>>)/gu)
    // The expression gives the name of each mark as a part of its own.
    .filter((_part, index) => index % 3 !== 2)
    .filter(Boolean)
    .map((part) => {
      const mark = /^<(?<name>\w+)>(?<content>.*)<\/\w+>$/u.exec(part)?.groups;
      return mark
        ? { content: mark.content ?? "", name: mark.name ?? "" }
        : { content: part, name: "" };
    });
