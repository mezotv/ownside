import { isFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const extensionAddress =
  /(?:chrome|moz|safari|edge|brave|opera|vivaldi)-extension:\/\//iu;
const codePosition = /:\d+(?::\d+)?\)?\s*$/u;
/** Messages from browser extensions and from observers that recover by themselves. */
const harmless = [
  /^Object Not Found Matching Id:\d+, MethodName:[A-Za-z_$][\w$]*, ParamCount:\d+$/u,
  /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)\.?$/u,
];
const isExtension = (text = "") => extensionAddress.test(text);
const isHarmless = (message: string) =>
  harmless.some((pattern) => pattern.test(message));

/** Whether the first position in a stack is inside a browser extension. */
const startsInExtension = (stack = "") =>
  isExtension(stack.split("\n").find((line) => codePosition.test(line)));
const withoutExtensions = (stack: string | undefined) =>
  stack
    ?.split("\n")
    .filter((line) => !(codePosition.test(line) && isExtension(line)))
    .join("\n");

const stringify = (value: Value) => {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};
const describe = (thrown: Error | Value) => {
  if (thrown instanceof Error) {
    const { message, name, stack } = thrown;
    return { errorType: name || "Error", message, stack };
  }
  if (isFields(thrown)) {
    return {
      errorType: textOf(thrown.name) || undefined,
      message: textOf(thrown.message) ?? stringify(thrown),
      stack: textOf(thrown.stack),
    };
  }
  return { errorType: undefined, message: String(thrown), stack: undefined };
};

export const describeException = (thrown: Error | Value): Fields => {
  const { errorType = "Error", message, stack } = describe(thrown);
  return {
    errorType,
    message: message || "Unknown Error",
    stack: withoutExtensions(stack),
  };
};

export const observeErrors = (
  signal: AbortSignal,
  report: (details: Fields) => void
) => {
  window.addEventListener(
    "error",
    ({ colno, error, filename, lineno, message }) => {
      const stack = error instanceof Error ? error.stack : undefined;
      const isHidden = error === null && message === "Script error.";
      if (
        !isExtension(filename) &&
        !startsInExtension(stack) &&
        !isHidden &&
        !isHarmless(message)
      ) {
        report({
          colno,
          errorType: error instanceof Error ? error.name || "Error" : "Error",
          filename,
          lineno,
          message: message || "Unknown Error",
          stack: withoutExtensions(stack),
        });
      }
    },
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    (event: PromiseRejectionEvent) => {
      const reason: Error | Value = event.reason;
      const { errorType = "Error", message, stack } = describe(reason);
      if (startsInExtension(stack)) {
        return;
      }
      const isError = reason instanceof Error;
      if (isError || !(isExtension(message) || isHarmless(message))) {
        report({
          errorType: isError ? errorType : "UnhandledRejection",
          message,
          stack: withoutExtensions(stack),
        });
      }
    },
    { signal }
  );
};
