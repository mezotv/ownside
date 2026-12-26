import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFields, listOf } from "@ownside/core/values";

import type { Expression } from "./expression.js";
import { parseExpression } from "./expression.js";
import { escapeHtml, show } from "./filters.js";

type Part = (scope: Fields) => string;
interface Piece {
  kind: "output" | "tag" | "text";
  text: string;
}

const marker =
  /\{\{-?(?<output>.*?)-?\}\}|\{%-?\s*(?<tag>.*?)\s*-?%\}|\{#.*?#\}/gsu;

const split = (source: string) => {
  const pieces: Piece[] = [];
  let end = 0;
  for (const match of source.matchAll(marker)) {
    const before = source.slice(end, match.index);
    end = match.index + match[0].length;
    pieces.push({
      kind: "text",
      text: /^\{[#%{]-/u.test(match[0]) ? before.trimEnd() : before,
    });
    const { output, tag } = match.groups ?? {};
    if (output !== undefined) {
      pieces.push({ kind: "output", text: output });
    } else if (tag !== undefined) {
      pieces.push({ kind: "tag", text: tag });
    }
    if (/-[%}]\}$/u.test(match[0])) {
      const rest = source.slice(end);
      end += rest.length - rest.trimStart().length;
    }
  }
  pieces.push({ kind: "text", text: source.slice(end) });
  return pieces;
};

const output =
  ({ isSafe, read }: Expression): Part =>
  (scope) => {
    const text = show(read(scope));
    return isSafe ? text : escapeHtml(text);
  };
const join = (parts: readonly Part[], scope: Fields) =>
  parts.map((part) => part(scope)).join("");

/** Builds the text of a form from Klaviyo's tags: values, conditions and loops. */
class TemplateParser {
  private readonly pieces: readonly Piece[];
  private position = 0;

  constructor(source: string) {
    this.pieces = split(source);
  }

  parse() {
    const { ending, parts } = this.block([]);
    if (ending) {
      throw new SyntaxError("Unexpected personalization tag");
    }
    return parts;
  }

  /** Read until one of the given tags. It returns that tag. */
  private block(endings: readonly string[]) {
    const parts: Part[] = [];
    while (this.position < this.pieces.length) {
      const piece = this.pieces[this.position];
      this.position += 1;
      if (piece?.kind === "text") {
        parts.push(() => piece.text);
      } else if (piece?.kind === "output") {
        parts.push(output(parseExpression(piece.text)));
      } else if (piece) {
        const [name = ""] = piece.text.split(/\s+/u);
        if (endings.includes(name)) {
          return { ending: piece.text, parts };
        }
        parts.push(this.tag(name, piece.text.slice(name.length)));
      }
    }
    if (endings.length > 0) {
      throw new SyntaxError("Unclosed personalization tag");
    }
    return { ending: undefined, parts };
  }

  private tag(name: string, rest: string): Part {
    switch (name) {
      case "for": {
        return this.loop(rest);
      }
      case "if": {
        return this.condition(rest);
      }
      default: {
        throw new SyntaxError(`Unknown personalization tag: ${name}`);
      }
    }
  }

  private condition(source: string): Part {
    const { read } = parseExpression(source);
    const { ending = "", parts } = this.block([
      "elif",
      "elseif",
      "else",
      "endif",
    ]);
    const [name = ""] = ending.split(/\s+/u);
    let other: Part | undefined;
    if (name === "else") {
      const { parts: rest } = this.block(["endif"]);
      other = (scope) => join(rest, scope);
    } else if (name !== "endif") {
      other = this.condition(ending.slice(name.length));
    }
    return (scope) =>
      read(scope) ? join(parts, scope) : (other?.(scope) ?? "");
  }

  private loop(source: string): Part {
    const match =
      /^\s*(?<first>\w+)(?:\s*,\s*(?<second>\w+))?\s+in\s+(?<list>.+)$/su.exec(
        source
      );
    const { first = "", list = "", second } = match?.groups ?? {};
    const { read } = parseExpression(list);
    const { ending, parts } = this.block(["else", "endfor"]);
    const { parts: empty } =
      ending === "else" ? this.block(["endfor"]) : { parts: [] };
    return (scope) => {
      const value = read(scope);
      const entries = isFields(value)
        ? Object.entries(value).map(([key, item]) => ({
            [first]: key,
            ...(second && { [second]: item }),
          }))
        : listOf(value).map((item) =>
            second
              ? { [first]: listOf(item)[0], [second]: listOf(item)[1] }
              : { [first]: item }
          );
      return entries.length > 0
        ? entries
            .map((names, index) =>
              join(parts, {
                ...scope,
                ...fieldsOf(names),
                loop: {
                  first: index === 0,
                  index: index + 1,
                  index0: index,
                  last: index === entries.length - 1,
                  length: entries.length,
                },
              })
            )
            .join("")
        : join(empty, scope);
    };
  }
}

/** A text with its tags filled in, or as written when a tag cannot be read. */
export interface Personalized {
  problem: Error | undefined;
  text: string;
}
export const personalize = (source: string, scope: Fields): Personalized => {
  // Klaviyo also accepts the filter arguments of its e-mail templates.
  const text = source.replaceAll(
    /\|(?<name>\w+)\s*:\s*(?<quote>["'])(?<value>.*?)\k<quote>/gu,
    "|$<name>($<quote>$<value>$<quote>)"
  );
  try {
    return {
      problem: undefined,
      text: join(new TemplateParser(text).parse(), scope),
    };
  } catch (error) {
    return {
      problem: error instanceof Error ? error : new Error(String(error)),
      text: source,
    };
  }
};
