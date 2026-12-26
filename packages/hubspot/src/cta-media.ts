import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const start = "@media";

/** The position after the brace that closes a block. */
const blockEnd = (css: string, from: number) => {
  let depth = 1;
  let index = from;
  while (depth > 0 && index < css.length) {
    const sign = css[index];
    if (sign === "{") {
      depth += 1;
    } else if (sign === "}") {
      depth -= 1;
    }
    index += 1;
  }
  return index;
};
/**
 * Decide media queries by the size of this page rather than that of a frame. Blocks
 * that do not match are removed. Styles without queries give undefined.
 */
export const resolveMedia = (
  css: string,
  matches: (query: string) => boolean
) => {
  let at = css.indexOf(start);
  if (at === -1) {
    return;
  }
  let position = 0;
  let resolved = "";
  while (at !== -1) {
    const open = css.indexOf("{", at);
    if (open === -1) {
      break;
    }
    const end = blockEnd(css, open + 1);
    const query = css.slice(at + start.length, open).trim();
    resolved += css.slice(position, at);
    if (matches(query)) {
      // The width of the frame must not decide a second time.
      const rule = query.includes("width") ? "(min-width: 0px)" : query;
      resolved += `${start} ${rule} { ${css.slice(open + 1, end - 1)} }`;
    }
    position = end;
    at = css.indexOf(start, end);
  }
  return `${resolved}${css.slice(position)}`.trim();
};

/** Answer frames that ask which of their styles apply to this page. */
export const followMedia = (
  signal: AbortSignal,
  answer: (id: number, stylesheets: Fields) => void
) => {
  const sheets = new Map<number, Fields>();
  const tell = (id: number, own: Fields) => {
    const resolved: Fields = {};
    for (const [name, css] of Object.entries(own)) {
      const text = resolveMedia(
        textOf(css) ?? "",
        (query) => matchMedia(query).matches
      );
      if (text) {
        resolved[name] = text;
      }
    }
    answer(id, resolved);
  };
  let cancel: (() => void) | undefined;
  window.addEventListener(
    "resize",
    () => {
      cancel?.();
      cancel = later(signal, 100, () => {
        for (const [id, own] of sheets) {
          tell(id, own);
        }
      });
    },
    { signal }
  );
  return (id: number, own: Fields) => {
    sheets.set(id, own);
    tell(id, own);
  };
};
