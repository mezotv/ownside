import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  parseFields,
  parseValue,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Session } from "./session.js";
import type { SiteStorage } from "./storage.js";

type Row = (string | number | null)[];
const longestSource = 4096;
const mostRows = 20;

const readRows = (value: Value): Row[] =>
  listOf(value)
    .slice(0, mostRows)
    .flatMap((item) => {
      const cells = listOf(item);
      const row = cells.filter(
        (cell): cell is Row[number] =>
          cell === null || isText(cell) || isNumber(cell)
      );
      return row.length >= 3 && row.length === cells.length ? [row] : [];
    });
const decodeSource = (text: string) => {
  let value: Value;
  try {
    const bytes = Uint8Array.from(
      atob(text.replaceAll("-", "+").replaceAll("_", "/")),
      (character) => character.codePointAt(0) ?? 0
    );
    value = parseValue(new TextDecoder().decode(bytes));
  } catch {
    // Text that is not base64 names no variations.
  }
  return value;
};

/** Remember the variations that an assistant showed before it linked here. */
export const rememberSource = (storage: SiteStorage, session: Session) => {
  const source = new URLSearchParams(location.search).get("dy_source");
  if (!source || source.length > longestSource) {
    return;
  }
  const exps = readRows(fieldsOf(decodeSource(source)).exps);
  if (exps.length) {
    storage.write(
      "_dy_ai_app_source",
      JSON.stringify({ exps, ses: session.id })
    );
  }
};
/** The remembered variations, for as long as the session lasts. */
export const sourceRows = (storage: SiteStorage, session: Session): Row[] => {
  const stored = parseFields(storage.read("_dy_ai_app_source"));
  if (stored?.ses === session.id) {
    return readRows(stored.exps);
  }
  if (stored) {
    storage.remove("_dy_ai_app_source");
  }
  return [];
};
