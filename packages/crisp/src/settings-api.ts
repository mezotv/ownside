import { replyText } from "@ownside/core/request";
import { fieldsOf, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const base = "https://client.crisp.chat/settings/";
const longestReply = 5_000_000;

/** Read public JSON settings. The text query comes first and has no name. */
export const loadSettings = async (
  path: string,
  signal: AbortSignal,
  clock = "",
  query: Fields = {}
): Promise<Fields> => {
  const named = Object.entries(query)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`);
  const search = [encodeURIComponent(clock), ...named].filter(Boolean);
  const response = await fetch(
    `${base}${path}${search.length ? `?${search.join("&")}` : ""}`,
    { signal }
  );
  const text = await replyText(response, longestReply, signal);
  return fieldsOf(parseValue(text ?? ""));
};

/** Local time as Crisp writes it, with months from zero. */
export const clockText = (parts: 5 | 6, now = new Date()) =>
  [
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
  ]
    .slice(0, parts)
    .join("-");
