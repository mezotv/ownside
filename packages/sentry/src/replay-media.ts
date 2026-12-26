import { closingAt } from "@ownside/replay/declarations";
import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

import { cleanWith } from "./addresses.js";
import { isPicture } from "./replay-options.js";

/** What starts a comment, an escape, a quoted text or an address without quotes. */
const mark = /\\|\/\*|["']|(?:src|url)\(\s*(?!["'\s])/giu;
const file = /^\s*data:/iu;
/** Fonts change how text looks and show nothing else. */
const font =
  /^\s*data:(?:font\/|application\/(?:x-)?font|application\/vnd\.ms-(?:fontobject|opentype))/iu;

/** Empty the addresses in a stylesheet that hold a file themselves, except for fonts. */
export const withoutFiles = (sheet: string) => {
  if (!/data:/iu.test(sheet)) {
    return sheet;
  }
  let kept = "";
  let at = 0;
  mark.lastIndex = 0;
  for (let found = mark.exec(sheet); found; found = mark.exec(sheet)) {
    const [text] = found;
    const from = found.index + text.length;
    if (text === "\\") {
      mark.lastIndex = from + 1;
    } else if (text === "/*") {
      const end = sheet.indexOf("*/", from);
      mark.lastIndex = end === -1 ? sheet.length : end + 2;
    } else {
      const end = closingAt(sheet, from, text.length === 1 ? text : ")");
      const start = sheet.slice(from, from + 100);
      if (file.test(start) && !font.test(start)) {
        kept += sheet.slice(at, from);
        at = end;
      }
      mark.lastIndex = end + 1;
    }
  }
  return kept + sheet.slice(at);
};

/** Where events hold the text of a stylesheet. Changed texts are in `texts`. */
const sheets = new Set([
  "_cssText",
  "replace",
  "replaceSync",
  "rule",
  "textContent",
  "texts",
]);
/** Leave out what would show blocked media again, or the whole event. */
export const withoutMedia = (event: ReplayEvent): ReplayEvent | undefined => {
  if (
    event.type === EventType.IncrementalSnapshot &&
    event.data.source === IncrementalSource.StyleDeclaration &&
    event.data.set &&
    isPicture(event.data.set.property, event.data.set.value ?? "")
  ) {
    return;
  }
  return event.type === EventType.FullSnapshot ||
    event.type === EventType.IncrementalSnapshot
    ? cleanWith(event, (text, key) =>
        sheets.has(key) ? withoutFiles(text) : text
      )
    : event;
};
