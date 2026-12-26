import type { StackEntry } from "./encoder.js";

const chromiumSource =
  /^(?:file|https?|blob|chrome-extension|native|eval|<anonymous>)/iu;
const otherSource = /^(?:file|https?|blob|chrome|resource|\[native)/iu;
const place = /^(?<file>.+?)(?::(?<line>\d+))?(?::(?<column>\d+))?$/u;

/** Split a line before the first source that follows the mark. */
const splitAt = (line: string, mark: string, source: RegExp) => {
  let index = line.indexOf(mark);
  while (index !== -1) {
    const rest = line.slice(index + 1);
    if (source.test(rest)) {
      return { method: line.slice(0, index), rest };
    }
    index = line.indexOf(mark, index + 1);
  }
};
const describe = (method: string, location: string): StackEntry => {
  const { column, file, line } = place.exec(location)?.groups ?? {};
  return {
    columnNumber: column === undefined ? undefined : Number(column),
    fileName: file,
    functionName: method || "?",
    lineNumber: line === undefined ? undefined : Number(line),
  };
};
const readLine = (text: string) => {
  const line = text.trim();
  if (line.startsWith("at ")) {
    const call = splitAt(line.slice(3), "(", chromiumSource);
    if (call) {
      const entry = describe(
        call.method.replace(/ $/u, ""),
        call.rest.replace(/\)$/u, "")
      );
      const isNative = entry.fileName?.includes("native") ?? false;
      return [isNative ? { ...entry, fileName: undefined } : entry];
    }
  }
  if (otherSource.test(line)) {
    return [describe("", line)];
  }
  const call = splitAt(line, "@", otherSource);
  return call ? [describe(call.method.replace(/\(.*\)$/u, ""), call.rest)] : [];
};

/**
 * Read the calls of an error. Unlike the reader that other packages share, this one keeps
 * the text that Chromium gives for evaluated code and leaves out calls without a name.
 * The server groups issues by a hash of the result.
 */
export const readCalls = (stack: string) => stack.split("\n").flatMap(readLine);
