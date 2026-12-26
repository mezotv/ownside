import { isFields, isNumber, isText, parseFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Project } from "./project.js";

/** A function of the application that replaces code from the snippet. */
export type PublishedCode = (...args: never[]) => void;
export interface CodePart {
  /** The ID of the nearest item that holds the code, such as a change. */
  id?: string | undefined;
  /** The name of the member that holds the code, such as `value`. */
  member: string;
  /** The published source, for comparison only. The client never runs it. */
  source: string;
}
export type CodeHook = (part: CodePart) => PublishedCode | undefined;

const templateText = /(?:[^\\`$]|\\[\s\S]|\$(?!\{))*/uy;
const pattern =
  /\/(?![*/])(?:[^\\/[\n\r]|\\.|\[(?:[^\]\\\n\r]|\\.)*\])+\/\w*/uy;
const token =
  /(?<blank>\s+|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/)|[\w$]+|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|[\s\S]/uy;
/** After these a slash starts a regular expression and does not divide. */
const beforePattern =
  /^(?:[!%&(*+,\-:;<=>?[^{|}~]|case|delete|do|else|in|new|of|return|throw|typeof|void)$/u;
const readAt = (expression: RegExp, text: string, index: number) => {
  expression.lastIndex = index;
  return expression.exec(text);
};

/** Find where a function literal ends, without running or changing it. */
const functionEnd = (text: string, start: number) => {
  const open: string[] = [];
  let index = start;
  let previous = "";
  while (index < text.length) {
    if (open.at(-1) === "`") {
      index += readAt(templateText, text, index)?.[0].length ?? 0;
      if (text[index] === "`") {
        open.pop();
        previous = "`";
        index += 1;
      } else {
        open.push("{");
        previous = "{";
        index += 2;
      }
      continue;
    }
    const literal = beforePattern.test(previous)
      ? readAt(pattern, text, index)
      : null;
    const match = literal ?? readAt(token, text, index);
    const [part = ""] = match ?? [];
    index += part.length || 1;
    if (match?.groups?.["blank"]) {
      continue;
    }
    previous = literal ? "/" : part;
    if (/^[([`{]$/u.test(part)) {
      open.push(part);
    } else if (/^[)\]}]$/u.test(part)) {
      open.pop();
      if (part === "}" && !open.length) {
        return index;
      }
    }
  }
  return text.length;
};

const codeMember = "ownsideCode";
/** Cut the project out of the snippet, with a number in place of its code. */
const readOutline = (text: string) => {
  const start = text.search(/\{\s*"accountId"\s*:/u);
  if (start === -1) {
    return;
  }
  const outline = /"(?:[^"\\]|\\[\s\S])*"|[{}]|\b(?:async\s+)?function\b/gu;
  const pieces: string[] = [];
  const sources: string[] = [];
  let depth = 0;
  let from = start;
  outline.lastIndex = start;
  let match = outline.exec(text);
  while (match) {
    const [part] = match;
    if (part === "{") {
      depth += 1;
    } else if (part === "}") {
      depth -= 1;
      if (depth === 0) {
        pieces.push(text.slice(from, outline.lastIndex));
        return { json: pieces.join(""), sources };
      }
    } else if (!part.startsWith('"')) {
      const end = functionEnd(text, match.index);
      pieces.push(
        text.slice(from, match.index),
        JSON.stringify({ [codeMember]: sources.length })
      );
      sources.push(text.slice(match.index, end));
      from = end;
      outline.lastIndex = end;
    }
    match = outline.exec(text);
  }
};

/** What the published client logs when it leaves the activation to the page. */
const manualMark = "Not activating (require API)";
export interface Published {
  /** The project lets addresses force a variation, which has no effect here. */
  allowsForce: boolean;
  /** The snippet was published for manual activation. */
  isManual: boolean;
  project: Project;
}

type Filled = Value | PublishedCode | Filled[] | { [key: string]: Filled };
/** Stands for an item whose code has no function. */
const missing = Symbol("missing");
interface Place {
  /** Whether the project itself holds the value. */
  atTop: boolean;
  id: string | undefined;
  member: string;
}

/**
 * Read the project from the text of a published snippet. Nothing in the text
 * runs. Items whose code the application does not replace are left out.
 */
export const readPublished = (
  text: string,
  code: CodeHook | undefined,
  onMissing: (part: CodePart) => void
): Published | undefined => {
  const outline = readOutline(text);
  const raw = parseFields(outline?.json);
  if (
    !outline ||
    !raw ||
    ![raw["accountId"], raw["projectId"], raw["revision"]].every(isText)
  ) {
    return;
  }
  const replace = (source: string, { id, member }: Place) => {
    const part = { id, member, source };
    const replacement = code?.(part);
    if (!replacement) {
      onMissing(part);
    }
    return replacement ?? missing;
  };
  const fill = (value: Value, place: Place): Filled | typeof missing => {
    if (Array.isArray(value)) {
      const items = value.map((item) => fill(item, { ...place, atTop: false }));
      const kept = items.filter((item) => item !== missing);
      // A campaign without one of its changes would distort its own results.
      const canShrink = place.atTop || place.member === "tags";
      return kept.length === items.length || canShrink ? kept : missing;
    }
    if (!isFields(value)) {
      return value;
    }
    const position = value[codeMember];
    const source = isNumber(position) ? outline.sources[position] : undefined;
    if (source !== undefined) {
      return replace(source, place);
    }
    const id = isText(value["id"]) ? value["id"] : place.id;
    const filled: Record<string, Filled> = {};
    for (const [member, item] of Object.entries(value)) {
      const result = fill(item, { atTop: false, id, member });
      if (result === missing) {
        return missing;
      }
      filled[member] = result;
    }
    return filled;
  };
  const published: object = Object.fromEntries(
    Object.entries(raw).map(([member, item]) => {
      const result = fill(item, { atTop: true, id: undefined, member });
      return [member, result === missing ? null : result];
    })
  );
  // SAFETY: Optimizely publishes this form, and its required texts are present.
  const project = published as Project;
  return {
    allowsForce: raw["enableForceParameters"] === true,
    isManual: text.includes(manualMark),
    project,
  };
};
