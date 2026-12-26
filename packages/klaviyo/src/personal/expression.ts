import type { Fields, Value } from "@ownside/core/values";
import { isFields, isNumber, isText } from "@ownside/core/values";

import { applyFilter, isKnownFilter } from "./filters.js";

/** Reads a value from the data of the visitor. */
export type Read = (scope: Fields) => Value;
export interface Expression {
  /** The author marked the result as HTML, or a filter already escaped it. */
  isSafe: boolean;
  read: Read;
}

const pattern =
  /\s*(?:(?<number>\d+(?:\.\d+)?)|(?<text>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(?<name>[A-Za-z_$][\w$]*)|(?<sign>\/\/|\*\*|===|!==|==|!=|<=|>=|[-+*/%<>()[\]{}.,|:~]))/uy;
interface Token {
  kind: "name" | "number" | "sign" | "text";
  text: string;
}

const tokenize = (source: string) => {
  const tokens: Token[] = [];
  const text = source.trim();
  pattern.lastIndex = 0;
  let end = 0;
  while (end < text.length) {
    pattern.lastIndex = end;
    const match = pattern.exec(text);
    if (!match) {
      throw new SyntaxError("Unexpected text in a personalization tag");
    }
    const kinds = ["name", "number", "sign", "text"] as const;
    const kind = kinds.find((name) => match.groups?.[name] !== undefined);
    if (kind) {
      tokens.push({ kind, text: match.groups?.[kind] ?? "" });
    }
    end = pattern.lastIndex;
  }
  return tokens;
};

const escapes = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);
const unquote = (text: string) =>
  text
    .slice(1, -1)
    .replaceAll(
      /\\(?<letter>.)/gu,
      (_match, letter: string) => escapes.get(letter) ?? letter
    );

const memberOf = (value: Value, name: Value): Value => {
  const key = String(name);
  if (Array.isArray(value)) {
    return key === "length" ? value.length : value[Number(key)];
  }
  if (isText(value)) {
    return key === "length" ? value.length : value[Number(key)];
  }
  return isFields(value) && Object.hasOwn(value, key) ? value[key] : undefined;
};

const includes = (list: Value, item: Value) => {
  if (Array.isArray(list)) {
    return list.includes(item);
  }
  if (isText(list)) {
    return list.includes(String(item));
  }
  return isFields(list) && Object.hasOwn(list, String(item));
};
const isEqual = (one: Value, other: Value) =>
  one === other ||
  (one ?? null) === (other ?? null) ||
  (isNumber(one) && isText(other) && one === Number(other)) ||
  (isText(one) && isNumber(other) && Number(one) === other);
const add = (one: Value, other: Value): Value =>
  isNumber(one) && isNumber(other)
    ? one + other
    : `${String(one)}${String(other)}`;
const isBefore = (one: Value, other: Value) =>
  isText(one) && isText(other) ? one < other : Number(one) < Number(other);
const isUpTo = (one: Value, other: Value) =>
  isText(one) && isText(other) ? one <= other : Number(one) <= Number(other);

type Operator = (one: Value, other: Value) => Value;
/** Operators by strength. Those that bind weakest come first. */
const levels: readonly Record<string, Operator>[] = [
  {
    "!=": (one, other) => !isEqual(one, other),
    "!==": (one, other) => one !== other,
    "<": isBefore,
    "<=": isUpTo,
    "==": isEqual,
    "===": (one, other) => one === other,
    ">": (one, other) => isBefore(other, one),
    ">=": (one, other) => isUpTo(other, one),
  },
  { "~": (one, other) => `${String(one ?? "")}${String(other ?? "")}` },
  { "+": add, "-": (one, other) => Number(one) - Number(other) },
  {
    "%": (one, other) => Number(one) % Number(other),
    "*": (one, other) => Number(one) * Number(other),
    "/": (one, other) => Number(one) / Number(other),
    "//": (one, other) => Math.floor(Number(one) / Number(other)),
  },
  { "**": (one, other) => Number(one) ** Number(other) },
];
const constants = new Map<string, Value>([
  ["false", false],
  ["none", null],
  ["null", null],
  ["true", true],
]);

/** Reads the expressions that Klaviyo's personalization tags can hold. */
class ExpressionParser {
  private isSafe = false;
  private position = 0;
  private readonly tokens: readonly Token[];

  constructor(source: string) {
    this.tokens = tokenize(source);
  }

  parse(): Expression {
    const read = this.choice();
    if (this.position < this.tokens.length) {
      throw new SyntaxError("Unexpected end of a personalization tag");
    }
    return { isSafe: this.isSafe, read };
  }

  private accept(text: string) {
    const token = this.tokens[this.position];
    const isFound = token?.kind !== "text" && token?.text === text;
    if (isFound) {
      this.position += 1;
      this.isSafe = false;
    }
    return isFound;
  }

  private expect(text: string) {
    if (!this.accept(text)) {
      throw new SyntaxError(`Expected ${text} in a personalization tag`);
    }
  }

  private take(...kinds: Token["kind"][]) {
    const token = this.tokens[this.position];
    if (!token || !kinds.includes(token.kind)) {
      throw new SyntaxError("Incomplete personalization tag");
    }
    this.position += 1;
    return token;
  }

  private choice(): Read {
    const read = this.either();
    if (!this.accept("if")) {
      return read;
    }
    const condition = this.either();
    const other = this.accept("else") ? this.choice() : undefined;
    return (scope) => (condition(scope) ? read(scope) : other?.(scope));
  }

  private either(): Read {
    let read = this.both();
    while (this.accept("or")) {
      const left = read;
      const right = this.both();
      read = (scope) => left(scope) || right(scope);
    }
    return read;
  }

  private both(): Read {
    let read = this.negation();
    while (this.accept("and")) {
      const left = read;
      const right = this.negation();
      read = (scope) => left(scope) && right(scope);
    }
    return read;
  }

  private negation(): Read {
    if (this.accept("not")) {
      const read = this.negation();
      return (scope) => !read(scope);
    }
    return this.membership();
  }

  private membership(): Read {
    const item = this.operation(0);
    const isNegated = this.accept("not");
    if (!isNegated && !this.accept("in")) {
      return item;
    }
    if (isNegated) {
      this.expect("in");
    }
    const list = this.operation(0);
    return (scope) => includes(list(scope), item(scope)) !== isNegated;
  }

  private operation(level: number): Read {
    const operators = levels[level];
    if (!operators) {
      return this.sign();
    }
    let read = this.operation(level + 1);
    let symbol = Object.keys(operators).find((name) => this.accept(name));
    while (symbol) {
      const left = read;
      const right = this.operation(level + 1);
      const operator = operators[symbol];
      read = (scope) => operator?.(left(scope), right(scope));
      symbol = Object.keys(operators).find((name) => this.accept(name));
    }
    return read;
  }

  private sign(): Read {
    if (this.accept("-")) {
      const read = this.sign();
      return (scope) => -Number(read(scope));
    }
    return this.accept("+") ? this.sign() : this.filtered();
  }

  private filtered(): Read {
    let read = this.member();
    while (this.accept("|")) {
      const { text: name } = this.take("name");
      if (!isKnownFilter(name)) {
        throw new SyntaxError(`Unknown personalization filter: ${name}`);
      }
      const input = read;
      const args = this.accept("(") ? this.list(")") : [];
      read = (scope) =>
        applyFilter(
          name,
          input(scope),
          args.map((argument) => argument(scope))
        );
      this.isSafe = ["e", "escape", "safe"].includes(name);
    }
    return read;
  }

  private member(): Read {
    let read = this.primary();
    for (;;) {
      const owner = read;
      if (this.accept(".")) {
        const { text } = this.take("name", "number");
        read = (scope) => memberOf(owner(scope), text);
      } else if (this.accept("[")) {
        const key = this.choice();
        this.expect("]");
        read = (scope) => memberOf(owner(scope), key(scope));
      } else {
        return read;
      }
    }
  }

  private list(end: string): Read[] {
    const items: Read[] = [];
    while (!this.accept(end)) {
      items.push(this.choice());
      if (!this.accept(",")) {
        this.expect(end);
        break;
      }
    }
    return items;
  }

  private primary(): Read {
    if (this.accept("(")) {
      const read = this.choice();
      this.expect(")");
      return read;
    }
    if (this.accept("[")) {
      const items = this.list("]");
      return (scope) => items.map((item) => item(scope));
    }
    const { kind, text } = this.take("name", "number", "text");
    if (kind === "text") {
      const value = unquote(text);
      return () => value;
    }
    if (kind === "number") {
      return () => Number(text);
    }
    return constants.has(text)
      ? () => constants.get(text)
      : (scope) => memberOf(scope, text);
  }
}

export const parseExpression = (source: string) =>
  new ExpressionParser(source).parse();
