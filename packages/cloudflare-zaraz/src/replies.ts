import {
  fieldsOf,
  isFields,
  isFlag,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/**
 * Zaraz answers with requests to make, and with JavaScript. This module reads the
 * plain statements in that code as data. It never runs any of it.
 */
export interface Instructions {
  /** Complete cookie strings. */
  cookies: string[];
  /** Triggers that the server has already handled. */
  executed: string[];
  /** Browser events that each tool wants, when the reply lists them. */
  listeners?: Fields;
  requests: { init: RequestInit; url: string }[];
  /** Code that has no equivalent here. */
  skipped: string[];
}

const cookieStatement = /\bd\.cookie=unescape\('(?<text>[^']*)'\);?/gu;
const executedStatement =
  /\bw\.zarazData\.executed\.push\("(?<name>[^"\\]*)"\);?/gu;
const listenerStatement =
  /\bzaraz\.__zarazMCListeners=(?<json>\{[^{}]*\})(?:;|$)/u;
const wrappers = /\(function\(w,\s*d\)\{|\}\)\(window,\s*document\)|[{};\s]/gu;

const unescapeText = (text: string) =>
  text.replaceAll(
    /%u(?<wide>[\da-f]{4})|%(?<narrow>[\da-f]{2})/giu,
    (match, wide?: string, narrow?: string) =>
      String.fromCodePoint(Number.parseInt(wide ?? narrow ?? match, 16))
  );
const captures = (code: string, pattern: RegExp, group: string) =>
  [...code.matchAll(pattern)].map(({ groups }) => groups?.[group] ?? "");

const textFields = (fields: Fields): Record<string, string> =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, text]) =>
      isText(text) ? [[name, text]] : []
    )
  );

/** Accept only the request settings that Zaraz uses. */
const readInit = (fields: Fields): RequestInit => {
  const { body, credentials, headers, keepalive, method, mode } = fields;
  const init: RequestInit = {
    credentials: credentials === "include" ? "include" : "same-origin",
    keepalive: isFlag(keepalive) && keepalive,
    mode: mode === "no-cors" ? "no-cors" : "cors",
  };
  if (isText(method)) {
    init.method = method;
  }
  if (isText(body)) {
    init.body = body;
  }
  if (isFields(headers)) {
    init.headers = new Headers(textFields(headers));
  }
  return init;
};

export const readReply = (reply: Fields): Instructions => {
  const blocks = listOf(reply.e).filter((code) => isText(code));
  const code = blocks.join("\n");
  return {
    cookies: captures(code, cookieStatement, "text").map(unescapeText),
    executed: captures(code, executedStatement, "name"),
    requests: listOf(reply.f).flatMap((request) => {
      const [url, init] = listOf(request);
      return isText(url) && /^https?:/u.test(url)
        ? [{ init: readInit(fieldsOf(init)), url }]
        : [];
    }),
    skipped: blocks.filter((block) =>
      block
        .replaceAll(cookieStatement, "")
        .replaceAll(executedStatement, "")
        .replaceAll(wrappers, "")
    ),
  };
};

/** Find the end of the JSON object that starts at an index. */
const objectEnd = (text: string, start: number) => {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === "\\") {
        index += 1;
      } else if (character === '"') {
        quoted = false;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return start;
};

/** The first answer is a script. Read the reply that it passes to its own handler. */
export const readScript = (script: string): Instructions => {
  const marker = "zaraz._p({";
  const at = script.lastIndexOf(marker);
  const start = at + marker.length - 1;
  const reply =
    at === -1
      ? undefined
      : parseFields(script.slice(start, objectEnd(script, start)));
  const instructions = readReply(reply ?? {});
  // Other assignments of an empty object belong to functions in the script.
  const listeners = [...script.matchAll(new RegExp(listenerStatement, "gu"))]
    .map(({ groups }) => parseFields(groups?.json))
    .findLast((found) => found && Object.keys(found).length > 0);
  return listeners ? { ...instructions, listeners } : instructions;
};
