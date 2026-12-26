import type { StackFrame } from "./events.js";
import type { Integration } from "./options.js";
import { withoutQuery } from "./urls.js";

const longestLine = 150;
const shownLength = 140;
const lead = 60;
const slack = 5;

/** Keep the part of a long line that surrounds a column. */
const snip = (line: string, column: number) => {
  const { length } = line;
  if (length <= longestLine) {
    return line;
  }
  let start = Math.max(Math.min(column, length) - lead, 0);
  start = start < slack ? 0 : start;
  let end = Math.min(start + shownLength, length);
  end = end > length - slack ? length : end;
  if (end === length) {
    start = Math.max(end - shownLength, 0);
  }
  const before = start > 0 ? "'{snip} " : "";
  const after = end < length ? " {snip}" : "";
  return `${before}${line.slice(start, end)}${after}`;
};

/** Add the source around a frame when the frame points into the page itself. */
export const applySourceContextToFrame = (
  frame: StackFrame,
  lines: string[],
  page: string,
  count: number
) => {
  if (frame.filename !== page || !frame.lineno || lines.length === 0) {
    return frame;
  }
  const at = Math.max(Math.min(lines.length, frame.lineno) - 1, 0);
  const cut = (from: number, to: number) =>
    lines.slice(from, to).map((line) => snip(line, 0));
  frame.pre_context = cut(Math.max(0, at - count), at);
  frame.context_line = snip(lines[at] ?? "", frame.colno ?? 0);
  frame.post_context = cut(at + 1, at + 1 + count);
  return frame;
};

/** Show the page's own source for errors in inline scripts. */
export const contextLinesIntegration = (
  options: { frameContextLines?: number } = {}
): Integration => ({
  name: "ContextLines",
  processEvent(event, _hint, client) {
    const exceptions = event.exception?.values;
    const html = document.documentElement.innerHTML;
    // The page around an inline script can show who is visiting.
    const withheld = client.getOptions()._maskReplay;
    if (withheld || !exceptions?.length || !html) {
      return event;
    }
    const count =
      options.frameContextLines ??
      client.getDataCollectionOptions().frameContextLines;
    const lines = ["<!DOCTYPE html>", "<html>", ...html.split("\n"), "</html>"];
    const page = withoutQuery(location.href);
    for (const { stacktrace } of exceptions) {
      for (const frame of stacktrace?.frames ?? []) {
        applySourceContextToFrame(frame, lines, page, count);
      }
    }
    return event;
  },
});
