import { isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export interface Redaction {
  /** Replace anything that looks like an email address. */
  email?: boolean;
  /** Replace the values of these query parameters in URLs. */
  queryParameters?: readonly string[];
}

const mask = "(redacted)";
// Without the lookbehind, a long word is read again from each of its characters.
const email =
  /(?<![^\s&=?#/;,"'<>])[^\s&=?#/;,"'<>]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/giu;
const flags = { email: 15, query: 16 };

/** Read the name of a parameter as a server does. */
export const parameterName = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};

const redactQuery = (text: string, names: ReadonlySet<string>) =>
  text.replaceAll(
    /(?<start>[?&])(?<name>[^=&#]+)=(?<value>[^&#]*)/gu,
    (pair, start: string, name: string) =>
      names.has(name.toLowerCase()) ||
      names.has(parameterName(name).toLowerCase())
        ? `${start}${name}=${mask}`
        : pair
  );

/** Build a function that cleans one value and reports what it had to remove. */
export const redactor = ({
  email: cleansEmail = false,
  queryParameters = [],
}: Redaction) => {
  const names = new Set(queryParameters.map((name) => name.toLowerCase()));
  const clean = (value: Value, report: (flag: number) => void): Value => {
    if (Array.isArray(value)) {
      return value.map((item: Value) => clean(item, report));
    }
    if (!isText(value)) {
      return value;
    }
    let text = value;
    if (names.size > 0) {
      text = redactQuery(text, names);
      if (text !== value) {
        report(flags.query);
      }
    }
    if (!cleansEmail) {
      return text;
    }
    const masked = text.replaceAll(email, mask);
    if (masked !== text) {
      report(flags.email);
    }
    return masked;
  };
  return clean;
};
