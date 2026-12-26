import { isText, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

const isError = (value: Value | Error): value is Error =>
  value instanceof Error || value instanceof DOMException;
const describe = (value: Value | Error): Fields => {
  if (isError(value)) {
    return { Message: value.message, Stack: value.stack };
  }
  return isText(value) ? { Message: value } : {};
};

/** Report uncaught errors, unhandled rejections and `console.error`. */
export const observePageErrors = (
  signal: AbortSignal,
  failed: (details: Fields) => void
) => {
  window.addEventListener(
    "error",
    (event) => {
      if (event instanceof ErrorEvent) {
        const position = isError(event.error)
          ? {
              "Column Number": numberOf(event.colno),
              Filename: event.filename,
              "Line Number": numberOf(event.lineno),
            }
          : {};
        failed({ Kind: "error", ...describe(event.error), ...position });
      }
    },
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) => failed({ Kind: "unhandledrejection", ...describe(reason) }),
    { signal }
  );
  const restore = wrapMethod(
    console,
    "error",
    (original) =>
      (...messages: Value[]) => {
        const [first] = messages;
        failed({ Kind: "console", Message: isText(first) ? first : undefined });
        original.apply(console, messages);
      }
  );
  signal.addEventListener("abort", restore, { once: true });
};
