/** What can hide a semicolon, and the semicolon itself. */
const mark = /\\|\/\*|["';]|url\(\s*(?!["'\s])/giu;

/**
 * Where a quoted text or an address without quotes ends: at the closing character, or at the
 * end when it is missing. Images inside styles can have many megabytes, on which one
 * expression for the whole text would fail.
 */
export const closingAt = (text: string, from: number, close: string) => {
  let at = from;
  while (at < text.length) {
    const end = text.indexOf(close, at);
    if (end === -1) {
      return text.length;
    }
    let slashes = 0;
    while (end - slashes > from && text[end - slashes - 1] === "\\") {
      slashes += 1;
    }
    if (slashes % 2 === 0) {
      return end;
    }
    at = end + 1;
  }
  return text.length;
};

/**
 * Where the declaration around a position ends, after its semicolon. Semicolons inside
 * comments, quoted texts and addresses do not count.
 */
export const declarationEnd = (style: string, from: number) => {
  mark.lastIndex = from;
  for (let found = mark.exec(style); found; found = mark.exec(style)) {
    const [text] = found;
    const next = found.index + text.length;
    if (text === ";") {
      return next;
    }
    if (text === "\\") {
      mark.lastIndex = next + 1;
    } else if (text === "/*") {
      const end = style.indexOf("*/", next);
      mark.lastIndex = end === -1 ? style.length : end + 2;
    } else {
      const close = text.length === 1 ? text : ")";
      mark.lastIndex = closingAt(style, next, close) + 1;
    }
  }
  return style.length;
};

/** Split a style attribute after each declaration. The parts joined give the same text. */
export const splitDeclarations = (style: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  while (start < style.length) {
    const end = declarationEnd(style, start);
    parts.push(style.slice(start, end));
    start = end;
  }
  return parts;
};

const data = /[(:"'\s]data:|^\s*base64,/iu;
/** Whether a value or declaration holds a file itself instead of its address. */
export const holdsData = (text: string) => data.test(text);
