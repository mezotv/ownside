export interface StackFrame {
  column?: string | undefined;
  file: string;
  line?: string | undefined;
  method?: string | undefined;
}

const chromiumLine = /^\s*at .*(?:\S:\d|\(native\))/u;
const place = /^(?<file>.+?)(?::(?<line>\d+))?(?::(?<column>\d+))?$/u;
const locate = (text: string) => {
  const { column, file, line } =
    place.exec(text.replaceAll(/[()]/gu, ""))?.groups ?? {};
  return { column, file: file ?? text, line };
};
const withoutPlaceholder = (file: string) =>
  file === "eval" || file === "<anonymous>" ? "" : file;

const readChromium = (text: string): StackFrame => {
  const line = text.trim().replace(/^at /u, "");
  // Evaluated code has no address, so use the call that evaluated it.
  const evaluated =
    /^(?<method>.*?) \((?:eval at [^()]*\()+(?<source>[^()]*)\)/u.exec(line);
  const { method, source } =
    (evaluated ?? /^(?<method>.*) \((?<source>.+:\d+:\d+)\)$/u.exec(line))
      ?.groups ?? {};
  const words = line.split(/\s+/u);
  const location = locate(source ?? words.at(-1) ?? "");
  return {
    ...location,
    file: withoutPlaceholder(location.file),
    method: method || (source ? undefined : words.slice(0, -1).join(" ")),
  };
};
/**
 * The address can contain an "@" too, and so can a quoted name. This searches the
 * text instead of matching a pattern, which takes very long for many quotes.
 */
const methodPart = (text: string) => {
  const closing = text.lastIndexOf('"', Math.max(text.lastIndexOf("@"), 0));
  const isQuoted = closing > 1 && text.lastIndexOf('"', closing - 2) !== -1;
  const end = text.indexOf("@", isQuoted ? closing : 0);
  return end === -1 ? undefined : text.slice(0, end);
};
const readOther = (text: string): StackFrame => {
  if (!/[@:]/u.test(text)) {
    return { file: "", method: text };
  }
  const method = methodPart(text);
  return {
    ...locate(method === undefined ? text : text.slice(method.length + 1)),
    method: method || undefined,
  };
};

/** Read the calls of an error from the stack format of any current browser. */
export const parseStack = ({ stack = "" }: Pick<Error, "stack">) => {
  const lines = stack.split("\n");
  const chromium = lines.filter((line) => chromiumLine.test(line));
  return chromium.length > 0
    ? chromium.map(readChromium)
    : lines
        .filter(
          (line) => line && !/^(?:eval@)?(?:\[native code\])?$/u.test(line)
        )
        .map(readOther);
};
/** One call in the text form that rrweb viewers show. */
export const formatFrame = ({ column, file, line, method }: StackFrame) => {
  const source = `${file}:${line ?? ""}:${column ?? ""}`;
  return method ? `${method} (${source})` : source;
};
