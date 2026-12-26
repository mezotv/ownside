import type { Item } from "./items.js";

/** Code inside a literal, and the names and positions that lead to it. */
export interface LiteralCode {
  code: string;
  path: string[];
}
export interface Literal {
  /** Everything that is not plain data. The value holds undefined in its place. */
  codes: LiteralCode[];
  value: Item;
}

const gap = /\s+|\/\/[^\n]*|\/\*[^]*?\*\//uy;
const word = /[\p{ID_Start}$_#\d][\p{ID_Continue}$\u200C\u200D]*/uy;
const amount = /-?(?:0[xX][\dA-Fa-f]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/uy;
const constant = /(?:true|false|null|undefined|void 0|!0|!1)(?![\w$])/uy;
const pattern = /\/(?:[^\n[/\\]|\\[^\n]|\[(?:[^\n\\\]]|\\[^\n])*\])+\/[a-z]*/uy;
const constants = new Map<string, Item>([
  ["!0", true],
  ["!1", false],
  ["false", false],
  ["null", null],
  ["true", true],
]);
/** A slash after one of these words starts a regular expression. */
const operators = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);
const heads = new Set(["for", "if", "while", "with"]);
const closers = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);
const escapes = new Map([
  ["0", "\0"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);
const escaped =
  /\\(?:u\{(?<point>[\dA-Fa-f]+)\}|u(?<unit>[\dA-Fa-f]{4})|x(?<byte>[\dA-Fa-f]{2})|(?<line>\r\n|[\n\r\u2028\u2029])|(?<other>[^]))/gu;
const unescaped = (text: string) =>
  text.replaceAll(escaped, (...found) => {
    // SAFETY: The last argument holds the named groups of the expression.
    const { byte, line, other, point, unit } = found.at(-1) as Record<
      string,
      string | undefined
    >;
    if (line !== undefined) {
      return "";
    }
    if (other !== undefined) {
      return escapes.get(other) ?? other;
    }
    return point === undefined
      ? String.fromCodePoint(Number.parseInt(unit ?? byte ?? "", 16))
      : String.fromCodePoint(Number.parseInt(point, 16));
  });

/**
 * Read a JavaScript literal as data. Nothing runs. Functions and other expressions
 * are skipped and reported as text. Text that this reader does not understand throws.
 */
export const readLiteral = (text: string, start = 0): Literal => {
  const codes: LiteralCode[] = [];
  let place = start;

  const fail = (reason: string): never => {
    throw new SyntaxError(`${reason} at character ${place}`);
  };
  const take = (expression: RegExp) => {
    expression.lastIndex = place;
    const found = expression.exec(text)?.[0];
    place += found?.length ?? 0;
    return found;
  };
  const skipGaps = () => {
    while (take(gap) !== undefined) {
      // Spaces and comments can alternate.
    }
  };
  const at = () => text[place] ?? "";

  const skipQuoted = () => {
    const quote = at();
    place += 1;
    while (at() !== quote) {
      if (!at() || at() === "\n") {
        fail("A string does not end");
      }
      place += at() === "\\" ? 2 : 1;
    }
    place += 1;
  };
  const skipTemplate = () => {
    place += 1;
    while (at() !== "`") {
      if (!at()) {
        fail("A template does not end");
      }
      if (text.startsWith("${", place)) {
        place += 2;
        // oxlint-disable-next-line no-use-before-define -- Templates hold code, and code holds templates.
        skipCode();
        if (at() !== "}") {
          fail("A template holds unreadable code");
        }
        place += 1;
      } else {
        place += at() === "\\" ? 2 : 1;
      }
    }
    place += 1;
  };
  /** Skip an expression up to the comma or bracket that ends it. */
  const skipCode = () => {
    const open: { closer: string; head: boolean }[] = [];
    // Whether a value just ended. A slash then divides.
    let operand = false;
    let name = "";
    const bracket = (character: string) => {
      const closer = closers.get(character);
      if (closer) {
        open.push({ closer, head: heads.has(name) });
        operand = false;
        return;
      }
      const last = open.pop();
      if (last?.closer !== character) {
        fail("A bracket has no partner");
      }
      operand = character === "]" || (character === ")" && !last?.head);
    };
    for (;;) {
      skipGaps();
      const character = at();
      if (!character) {
        fail("Code does not end");
      }
      if (!open.length && ",)]}".includes(character)) {
        return;
      }
      const found = take(word);
      if (found !== undefined) {
        const member = text[place - found.length - 1] === ".";
        operand = member || !operators.has(found);
        name = member ? "" : found;
        continue;
      }
      if (character === '"' || character === "'") {
        skipQuoted();
        operand = true;
      } else if (character === "`") {
        skipTemplate();
        operand = true;
      } else if (character === "/" && !operand) {
        if (take(pattern) === undefined) {
          fail("A regular expression does not end");
        }
        operand = true;
      } else if ("()[]{}".includes(character)) {
        bracket(character);
        place += 1;
      } else if (/\+\+|--/uy.test(text.slice(place, place + 2))) {
        // The step belongs to the value before or after it.
        place += 2;
      } else {
        operand = false;
        place += 1;
      }
      name = "";
    }
  };

  const readPlain = (): { value: Item } | undefined => {
    const from = place;
    const character = at();
    if (character === '"' || character === "'") {
      skipQuoted();
      return { value: unescaped(text.slice(from + 1, place - 1)) };
    }
    if (character === "`") {
      skipTemplate();
      const inner = text.slice(from + 1, place - 1);
      return /(?<!\\)\$\{/u.test(inner)
        ? undefined
        : { value: unescaped(inner.replaceAll("\r\n", "\n")) };
    }
    const known = take(constant);
    if (known !== undefined) {
      return { value: constants.get(known) };
    }
    const digits = take(amount);
    if (digits !== undefined) {
      return {
        value: digits.startsWith("-")
          ? -Number(digits.slice(1))
          : Number(digits),
      };
    }
  };
  const readKey = () => {
    const character = at();
    if (character === '"' || character === "'") {
      const from = place;
      skipQuoted();
      return unescaped(text.slice(from + 1, place - 1));
    }
    return take(word) ?? fail("A name is missing");
  };
  const readList = (path: string[]) => {
    const list: Item[] = [];
    place += 1;
    skipGaps();
    while (at() !== "]") {
      // oxlint-disable-next-line no-use-before-define -- Lists hold values, and values can be lists.
      list.push(readValue([...path, String(list.length)]));
      if (at() === ",") {
        place += 1;
        skipGaps();
      } else if (at() !== "]") {
        fail("A list does not end");
      }
    }
    place += 1;
    return list;
  };
  const readRecord = (path: string[]) => {
    const entries: [string, Item][] = [];
    place += 1;
    skipGaps();
    while (at() !== "}") {
      const from = place;
      const key = readKey();
      skipGaps();
      if (at() === ":") {
        place += 1;
        // oxlint-disable-next-line no-use-before-define -- Records hold values, and values can be records.
        entries.push([key, readValue([...path, key])]);
      } else if (at() === "(") {
        skipCode();
        codes.push({
          code: `function ${text.slice(from, place)}`,
          path: [...path, key],
        });
        entries.push([key, undefined]);
      } else {
        fail(`The member "${key}" has no value`);
      }
      if (at() === ",") {
        place += 1;
        skipGaps();
      } else if (at() !== "}") {
        fail("A record does not end");
      }
    }
    place += 1;
    // Object.fromEntries never sets a prototype, whatever the names are.
    return Object.fromEntries(entries);
  };
  const ends = () => {
    skipGaps();
    return !at() || ",;)]}".includes(at());
  };
  const readValue = (path: string[]): Item => {
    skipGaps();
    const from = place;
    const known = codes.length;
    if (at() === "{" || at() === "[") {
      const value = at() === "{" ? readRecord(path) : readList(path);
      if (ends()) {
        return value;
      }
    } else {
      const plain = readPlain();
      if (plain && ends()) {
        return plain.value;
      }
    }
    // The value is part of an expression, or it is code.
    place = from;
    codes.length = known;
    skipCode();
    codes.push({ code: text.slice(from, place).trimEnd(), path });
    return undefined;
  };

  const value = readValue([]);
  return { codes, value };
};
