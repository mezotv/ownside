import type { Fields } from "@ownside/core/values";

const repeatLimit = 60_000;
const messageLimit = 500;
const stackLimit = 2000;
const harmless = [
  "ResizeObserver loop completed with undelivered notifications",
  "ResizeObserver loop limit exceeded",
];

/** Where an error happened, and any further properties to report with it. */
export interface ErrorDetails extends Fields {
  colno?: number | string;
  filename?: string;
  lineno?: number | string;
}

const fromThisSite = (file: string | undefined, stack: string) => {
  if (file) {
    return !URL.canParse(file) || new URL(file).origin === location.origin;
  }
  return !stack || stack.includes(location.origin);
};

const toNumber = (value: number | string | undefined) =>
  Math.trunc(Number(value ?? 0)) || undefined;

/** Describe errors from the site's own scripts, each at most once a minute. */
export const errorFilter = () => {
  const seenAt = new Map<string, number>();
  return (error: Error, details: ErrorDetails = {}): Fields | undefined => {
    const { colno, lineno, ...rest } = details;
    const { message = "", name, stack = "" } = error;
    if (
      harmless.some((text) => message.includes(text)) ||
      !fromThisSite(details.filename, stack)
    ) {
      return;
    }
    const now = Date.now();
    for (const [key, time] of seenAt) {
      if (now - time >= repeatLimit) {
        seenAt.delete(key);
      }
    }
    const key = JSON.stringify([name, message, rest.filename, lineno, colno]);
    if (seenAt.has(key)) {
      return;
    }
    seenAt.set(key, now);
    return {
      columnNumber: toNumber(colno),
      fileName: details.filename || undefined,
      lineNumber: toNumber(lineno),
      message: message.slice(0, messageLimit) || "Unknown error",
      stack: stack.slice(0, stackLimit),
      ...rest,
    };
  };
};

/** Rybbit never sees where a plain message or a rejected value came from. */
const withoutStack = (message: string) => {
  const error = new Error(message);
  error.stack = `Error: ${message}`;
  return error;
};

export const observeErrors = (
  signal: AbortSignal,
  report: (error: Error, details: ErrorDetails) => void
) => {
  window.addEventListener(
    "error",
    ({ colno, error, filename, lineno, message }) =>
      report(error || withoutStack(message), { colno, filename, lineno }),
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) =>
      report(reason instanceof Error ? reason : withoutStack(String(reason)), {
        type: "unhandledrejection",
      }),
    { signal }
  );
};
