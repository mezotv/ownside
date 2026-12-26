/** One escaped character of UTF-8, or a "+" for a space. */
const escaped =
  /%[0-7][\da-f]|%[cd][\da-f]%[89ab][\da-f]|%e[\da-f](?:%[89ab][\da-f]){2}|%f[0-7](?:%[89ab][\da-f]){3}|\+/giu;
const parameterName = /(?<=^|[?&])[^?&=]+/gu;

const decode = (escape: string) => {
  if (escape === "+") {
    return " ";
  }
  try {
    return decodeURIComponent(escape);
  } catch {
    return escape;
  }
};

export interface DecodedNames {
  /** The place in the original text of a range in the decoded text. */
  original: (range: [start: number, end: number]) => [number, number];
  text: string;
}

/**
 * Read the names of parameters as a server does. Values stay as written, and so do broken escapes.
 * Gives nothing if no name contains an escape.
 */
export const decodeNames = (text: string): DecodedNames | undefined => {
  const starts: number[] = [];
  const ends: number[] = [];
  let decoded = "";
  let position = 0;
  const copyUntil = (end: number) => {
    decoded += text.slice(position, end);
    for (; position < end; position += 1) {
      starts.push(position);
      ends.push(position + 1);
    }
  };
  for (const name of text.matchAll(parameterName)) {
    for (const escape of name[0].matchAll(escaped)) {
      copyUntil(name.index + escape.index);
      const character = decode(escape[0]);
      const end = position + escape[0].length;
      for (const unit of character.split("")) {
        decoded += unit;
        starts.push(position);
        ends.push(end);
      }
      position = end;
    }
  }
  if (position === 0) {
    return undefined;
  }
  copyUntil(text.length);
  return {
    original: ([start, end]) => [
      starts[start] ?? text.length,
      ends[end - 1] ?? text.length,
    ],
    text: decoded,
  };
};
