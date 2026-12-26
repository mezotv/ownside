import type { StackFrame } from "./events.js";

export type LineParser = (line: string) => StackFrame | undefined;
/** A priority and a parser. Lower numbers run first. */
export type StackLineParser = [number, LineParser];
export type StackParser = (
  stack: string,
  skipLines?: number,
  framesToPop?: number
) => StackFrame[];

const unknownName = "?";
const frameLimit = 50;
const lineLimit = 1024;

const position = (text: string | undefined) =>
  text ? Number(text) : undefined;

const makeFrame = (
  filename: string | undefined,
  name: string,
  line?: number,
  column?: number
) => {
  const frame: StackFrame = {
    filename,
    function: name === "<anonymous>" ? unknownName : name,
    in_app: true,
  };
  if (line !== undefined) {
    frame.lineno = line;
  }
  if (column !== undefined) {
    frame.colno = column;
  }
  return frame;
};

/** Safari reports extension code with the protocol in the function name. */
const extension = (name: string, filename: string | undefined) => {
  const kind = ["safari-extension", "safari-web-extension"].find((protocol) =>
    name.includes(protocol)
  );
  return kind
    ? {
        filename: `${kind}:${filename}`,
        name: name.includes("@") ? (name.split("@")[0] ?? "") : unknownName,
      }
    : { filename, name };
};

const dataUri = /at (?<name>.+?) ?\(data:(?<type>.+?),/u;
const bareLocation = /^\s*at (?<file>\S+?):(?<line>\d+):(?<column>\d+)\s*$/iu;
const chromeLine =
  /^\s*at (?:(?<name>.+?\)(?: \[.+\])?|.*?) ?\((?:address at )?)?(?:async )?(?<file>(?:<anonymous>|[-a-z]+:|.*bundle|\/)?.*?)(?::(?<line>\d+))?(?::(?<column>\d+))?\)?\s*$/iu;
const chromeEval = /\((?<file>\S*):(?<line>\d+):(?<column>\d+)\)/u;

export const chromeStackLineParser: StackLineParser = [
  30,
  (text) => {
    const data = dataUri.exec(text)?.groups;
    if (data) {
      return { filename: `<data:${data.type}>`, function: data.name };
    }
    const bare = bareLocation.exec(text)?.groups;
    if (bare) {
      const { column, file, line } = bare;
      return makeFrame(file, unknownName, position(line), position(column));
    }
    const parts = chromeLine.exec(text)?.groups;
    if (!parts) {
      return;
    }
    const inner = parts.file?.startsWith("eval")
      ? chromeEval.exec(parts.file)?.groups
      : undefined;
    const { column, file, line } = { ...parts, ...inner };
    const { filename, name } = extension(parts.name || unknownName, file);
    return makeFrame(filename, name, position(line), position(column));
  },
];

const geckoLine =
  /^\s*(?<name>.*?)(?:\((?<args>.*?)\))?(?:^|@)?(?<file>(?:[-a-z]+)?:\/.*?|\[native code\]|[^@]*(?:bundle|\d+\.js)|\/[\w\-. /=]+)(?::(?<line>\d+))?(?::(?<column>\d+))?\s*$/iu;
const geckoEval =
  /(?<file>\S+) line (?<line>\d+)(?: > eval line \d+)* > eval/iu;

export const geckoStackLineParser: StackLineParser = [
  50,
  (text) => {
    const parts = geckoLine.exec(text)?.groups;
    if (!parts) {
      return;
    }
    const inner = parts.file?.includes(" > eval")
      ? geckoEval.exec(parts.file)?.groups
      : undefined;
    const { file, line } = { ...parts, ...inner };
    const label = parts.name || (inner ? "eval" : unknownName);
    const { filename, name } = extension(label, file);
    return makeFrame(
      filename,
      name,
      position(line),
      inner ? undefined : position(parts.column)
    );
  },
];

const patternParser =
  (pattern: RegExp): LineParser =>
  (text) => {
    const parts = pattern.exec(text)?.groups;
    return (
      parts &&
      makeFrame(
        parts.file,
        parts.name || parts.other || unknownName,
        position(parts.line),
        position(parts.column)
      )
    );
  };
export const winjsStackLineParser: StackLineParser = [
  40,
  patternParser(
    /^\s*at (?:(?<name>(?:\[object object\])?.+) )?\(?(?<file>[-a-z]+:.*?):(?<line>\d+)(?::(?<column>\d+))?\)?\s*$/iu
  ),
];
export const opera10StackLineParser: StackLineParser = [
  10,
  patternParser(
    / line (?<line>\d+).*script (?:in )?(?<file>\S+)(?:: in function (?<name>\S+))?$/iu
  ),
];
export const opera11StackLineParser: StackLineParser = [
  20,
  patternParser(
    / line (?<line>\d+), column (?<column>\d+)\s*(?:in (?:<anonymous function: (?<name>[^>]+)>|(?<other>[^)]+))\(.*\))? in (?<file>.*):\s*$/iu
  ),
];

const isCapture = (frame: StackFrame | undefined) =>
  /captureMessage|captureException/u.test(frame?.function ?? "");

/** Drop this SDK's own frames and put the oldest call first. */
const tidy = (newestFirst: StackFrame[]) => {
  const frames = [...newestFirst];
  if (frames.at(-1)?.function?.includes("sentryWrapped")) {
    frames.pop();
  }
  frames.reverse();
  for (let removed = 0; removed < 2 && isCapture(frames.at(-1)); removed += 1) {
    frames.pop();
  }
  const nearest = frames.at(-1)?.filename;
  return frames.slice(0, frameLimit).map((frame) => ({
    ...frame,
    filename: frame.filename || nearest,
    function: frame.function || unknownName,
  }));
};

const webpackError = /\(error: (?<inner>.*)\)/u;

export const createStackParser = (
  ...entries: StackLineParser[]
): StackParser => {
  const parsers = entries
    .toSorted(([first], [second]) => first - second)
    .map(([, parser]) => parser);
  const parseLine = (line: string) => {
    for (const parser of parsers) {
      const frame = parser(line);
      if (frame) {
        return frame;
      }
    }
  };
  return (stack, skipLines = 0, framesToPop = 0) => {
    const frames: StackFrame[] = [];
    for (const raw of stack.split("\n").slice(skipLines)) {
      const line = raw.slice(0, lineLimit).replace(webpackError, "$<inner>");
      const frame = line.includes("Error: ") ? undefined : parseLine(line);
      if (frame) {
        frames.push(frame);
      }
      if (frames.length >= frameLimit + framesToPop) {
        break;
      }
    }
    return tidy(frames.slice(framesToPop));
  };
};

export const defaultStackLineParsers = [
  chromeStackLineParser,
  geckoStackLineParser,
];
export const defaultStackParser = createStackParser(...defaultStackLineParsers);
