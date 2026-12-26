import type { Fields, Value } from "@ownside/core/values";
import { isFields } from "@ownside/core/values";
import { parseStack } from "@ownside/replay/stack";

import type { Clock, StackLine } from "./events.js";
import type { Privacy } from "./privacy.js";
import type { Stream } from "./stream.js";

const mostErrors = 100;
const mostLines = 20;
const longestMessage = 1000;
const chromiumLine = /^\s*at .*(?:\S+:\d+|\(native\))/u;

/** Sort the keys so that equal values always give the same text. */
const sortKeys = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (!isFields(value)) {
    return value;
  }
  const sorted: Fields = {};
  for (const key of Object.keys(value).toSorted()) {
    sorted[key] = sortKeys(value[key]);
  }
  return sorted;
};
const describeValue = (value: Value | Error) => {
  if (value instanceof Error) {
    return String(value);
  }
  try {
    return JSON.stringify(sortKeys(value)) ?? "";
  } catch {
    // The page can throw a value that contains itself.
    return String(value);
  }
};
const shorten = (text: string) =>
  text.length <= longestMessage
    ? text
    : `${text.slice(0, longestMessage - 3)}...`;

const describeError = (message: string, error: Value | Error) => {
  if (!error) {
    return message;
  }
  const text = shorten(describeValue(error));
  if (!message || (error instanceof Error && message.includes(text))) {
    return message || text;
  }
  return `${message} ${text}`;
};

const describeStack = (stack: string): StackLine[] => {
  const lines = stack.split("\n");
  const chromium = lines.filter((line) => chromiumLine.test(line));
  return (chromium.length > 0 ? chromium : lines)
    .flatMap((source) =>
      parseStack({ stack: source }).map(
        ({ column, file, line, method }): StackLine => {
          const described: StackLine = { source };
          if (column) {
            described.columnNumber = Number(column);
          }
          if (line) {
            described.lineNumber = Number(line);
          }
          if (file) {
            described.fileName = file;
          }
          if (method) {
            described.functionName = method;
          }
          return described;
        }
      )
    )
    .slice(0, mostLines);
};

/** Report uncaught errors, at most 100 for each page load. */
export const watchErrors = (
  signal: AbortSignal,
  now: Clock,
  privacy: Privacy,
  stream: Stream
) => {
  let count = 0;
  const add = (
    error: Value | Error,
    message: string,
    filename: string,
    lineno: number
  ) => {
    if (!(error || message || filename || lineno) || count >= mostErrors) {
      return;
    }
    count += 1;
    stream.append("error", {
      filename,
      lineno,
      text: privacy.message(describeError(message, error)),
      trace:
        error instanceof Error && error.stack
          ? describeStack(error.stack)
          : null,
      ...now(),
    });
  };
  window.addEventListener(
    "error",
    ({ error, filename, lineno, message }) =>
      add(error, message, filename, lineno),
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) => add(reason, "Uncaught (in promise)", "", 0),
    { signal }
  );
};
