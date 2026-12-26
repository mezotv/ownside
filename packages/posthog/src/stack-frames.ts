import type { Properties } from "./values.js";

export interface StackFrame extends Properties {
  platform: "web:javascript";
  filename: string | undefined;
  function: string;
  in_app: boolean;
  lineno?: number;
  colno?: number;
  chunk_id?: string;
}

const mostFrames = 50;
const mostLines = 1000;
const longestLine = 1024;
const longestLoop = 10;
const pageSchemes = new Set([
  "http",
  "https",
  "file",
  "blob",
  "app",
  "capacitor",
  "ionic",
  "webpack",
  "webpack-internal",
  "ng",
]);
const isPageCode = (file: string) => {
  if (!file || file === "<anonymous>") {
    return false;
  }
  const scheme = /^(?<name>[a-z][a-z0-9.+-]+):/iu.exec(file)?.groups?.name;
  return !scheme || pageSchemes.has(scheme.toLowerCase());
};

interface Place {
  file: string;
  line?: string | undefined;
  column?: string | undefined;
}
/** Safari hides the address of an extension and names it before the function. */
const extensionOf = (name: string) =>
  ["safari-web-extension", "safari-extension"].find((kind) =>
    name.includes(kind)
  );
const frameOf = (name: string, { column, file, line }: Place): StackFrame => {
  const extension = extensionOf(name);
  const shown = extension ? name.split("@")[0] || "?" : name;
  const filename = extension ? `${extension}:${file}` : file;
  const frame: StackFrame = {
    filename,
    function: shown === "<anonymous>" || !shown ? "?" : shown,
    in_app: isPageCode(filename),
    platform: "web:javascript",
  };
  if (line) {
    frame.lineno = Number(line);
  }
  if (column) {
    frame.colno = Number(column);
  }
  return frame;
};

const position = /^(?<file>.*?)(?::(?<line>\d+))?(?::(?<column>\d+))?$/u;
const placeOf = (text: string): Place => {
  const { column, file = text, line } = position.exec(text)?.groups ?? {};
  return { column, file, line };
};
/** Chrome, Edge and Node write "at name (address:line:column)". */
const readChromium = (text: string) => {
  const call = /^\s*at (?<call>.+?)\s*$/u.exec(text)?.groups?.call;
  if (!call) {
    return;
  }
  const { inner, name } =
    /^(?<name>.*?) ?\((?<inner>.*)\)$/u.exec(call)?.groups ?? {};
  if (inner === undefined) {
    return frameOf("?", placeOf(call.replace(/^async /u, "")));
  }
  // Evaluated code has no address, so use the call that evaluated it.
  const source = inner.startsWith("eval")
    ? /\((?<source>[^()\s]*:\d+:\d+)\)/u.exec(inner)?.groups?.source
    : undefined;
  return frameOf(
    name || "?",
    placeOf(source ?? inner.replace(/^address at /u, ""))
  );
};
/** Firefox and Safari write "name@address:line:column". */
const readGecko = (text: string) => {
  const line = text.trim();
  const split = line.lastIndexOf("@");
  const address = line.slice(split + 1);
  if (
    !/^(?:[-a-z]*:?\/|\[native code\]|.*(?:bundle|\d+\.js))/iu.test(address)
  ) {
    return;
  }
  const name = split > 0 ? line.slice(0, split) : "";
  const evaluated = /^(?<file>\S+) line (?<line>\d+).* > eval/iu.exec(address);
  if (evaluated?.groups) {
    const { file = "", line: at } = evaluated.groups;
    return frameOf(name || "eval", { file, line: at });
  }
  return frameOf(name, placeOf(address));
};

const isSame = (first?: StackFrame, second?: StackFrame) =>
  first !== undefined &&
  second !== undefined &&
  first.filename === second.filename &&
  first.function === second.function &&
  first.lineno === second.lineno &&
  first.colno === second.colno;

interface Loop {
  start: number;
  length: number;
}
/** Remove the last round of calls if it repeats the round before it. */
const foldTail = (frames: StackFrame[]): Loop | undefined => {
  for (let length = 1; length <= longestLoop; length += 1) {
    const second = frames.length - length;
    const first = second - length;
    if (first < 0) {
      return;
    }
    const repeats = frames
      .slice(second)
      .every((frame, index) => isSame(frame, frames[first + index]));
    if (repeats) {
      frames.length = second;
      return { length, start: first };
    }
  }
};
/** Count the calls after a loop that begin another, unfinished round. */
const unfinished = (frames: StackFrame[], { length, start }: Loop) => {
  let end = start + length;
  while (end < frames.length && isSame(frames[end], frames[end - length])) {
    end += 1;
  }
  return end - start - length;
};
const beforeLoop = (frames: StackFrame[], { length, start }: Loop) => {
  let from = start;
  while (from > 0 && isSame(frames[from - 1], frames[from - 1 + length])) {
    from -= 1;
  }
  return start - from;
};
const isEarlier = (first: string[], second: string[]) => {
  const index = first.findIndex((key, at) => key !== second[at]);
  return index !== -1 && (first[index] ?? "") < (second[index] ?? "");
};
/** Start a stack that is one endless loop at the same call every time. */
const steady = (frames: StackFrame[]) => {
  const keys = frames.map((frame) =>
    [
      frame.function,
      frame.filename,
      frame.lineno,
      frame.colno,
      frame.module,
    ].join("|")
  );
  const roundFrom = (start: number) => [
    ...keys.slice(start),
    ...keys.slice(0, start),
  ];
  let best = 0;
  for (let start = 1; start < keys.length; start += 1) {
    if (isEarlier(roundFrom(start), roundFrom(best))) {
      best = start;
    }
  }
  return [...frames.slice(best), ...frames.slice(0, best)];
};
/** Show each repeated round of calls once, wherever the recursion was cut off. */
const tidyLoops = (given: StackFrame[], loops: Loop[]) => {
  let frames = given;
  const latest = loops.toSorted((first, second) => second.start - first.start);
  const outermost = latest.at(-1);
  if (outermost) {
    const extra = beforeLoop(frames, outermost);
    frames.splice(outermost.start - extra, extra);
    for (const loop of latest) {
      loop.start -= extra;
    }
  }
  for (const loop of latest) {
    const extra = unfinished(frames, loop);
    const end = loop.start + loop.length;
    if (extra > 0) {
      frames.splice(end + extra === frames.length ? end : loop.start, extra);
    }
  }
  if (
    loops.some(({ length, start }) => start === 0 && length === frames.length)
  ) {
    frames = steady(frames);
  }
  return frames;
};

/** Read a stack trace in any browser's format. The newest call comes last. */
export const readFrames = (stack: string, skip = 0): StackFrame[] => {
  const frames: StackFrame[] = [];
  let loops: Loop[] = [];
  for (const raw of stack.split("\n").slice(skip, skip + mostLines)) {
    const line = raw.replace(/\(error: (?<text>.*)\)/u, "$<text>");
    const frame =
      raw.length > longestLine || /\S*Error: /u.test(line)
        ? undefined
        : (readChromium(line) ?? readGecko(line));
    if (!frame) {
      continue;
    }
    frames.push(frame);
    const loop = foldTail(frames);
    if (loop) {
      loops = [
        ...loops.filter((known) => known.start + known.length <= loop.start),
        loop,
      ];
    }
    const lead = loops[0] ? beforeLoop(frames, loops[0]) : 0;
    let shown = frames.length - lead;
    for (const known of loops) {
      shown -= unfinished(frames, known);
    }
    if (shown >= mostFrames) {
      break;
    }
  }
  const newestLast = tidyLoops(frames, loops).toReversed();
  const known = newestLast.at(-1)?.filename;
  return newestLast.slice(0, mostFrames).map((frame) => ({
    ...frame,
    filename: frame.filename || known,
  }));
};

interface BundledWindow extends Window {
  /** Build tools map the stack of each bundle to the ID of its source map. */
  _posthogChunkIds?: Record<string, string>;
  _debugIds?: Record<string, string>;
}
/** Find the uploaded source map of each file. */
export const chunkIds = (page: BundledWindow = window) => {
  const known = new Map<string, string>();
  const ids = { ...page._debugIds, ...page._posthogChunkIds };
  for (const [stack, id] of Object.entries(ids)) {
    const file = readFrames(stack).findLast(({ filename }) => filename);
    if (file?.filename && id) {
      known.set(file.filename, id);
    }
  }
  return known;
};
