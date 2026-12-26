import { isCallable } from "@ownside/core/callable";

import {
  objectOf,
  constructorName,
  inspect,
  isError,
  isPlain,
  isString,
  member,
  shorten,
} from "./detail.js";
import type { Detail, Loose } from "./detail.js";
import { normalize, skipNormalizing } from "./normalize.js";
import type { Integration } from "./options.js";

export interface ExtraErrorDataOptions {
  /** Levels of nested values to keep. */
  depth?: number;
  captureErrorCause?: boolean;
}

/** Event fields already hold these. */
const known = new Set([
  "name",
  "message",
  "stack",
  "line",
  "column",
  "fileName",
  "lineNumber",
  "columnNumber",
  "toJSON",
]);
const nameOf = (error: Error) => error.name || constructorName(error) || "";

const readError = (error: Error, withCause: boolean, limit: number): Loose => {
  const result: Loose = {};
  for (const [key, value] of Object.entries<Detail>(objectOf(error))) {
    if (!known.has(key)) {
      result[key] =
        isError(value) || isString(value)
          ? shorten(String(value), limit)
          : value;
    }
  }
  const cause = member(error, "cause");
  if (withCause && cause !== undefined) {
    result.cause = isError(cause)
      ? { [nameOf(cause)]: readError(cause, false, limit) }
      : cause;
  }
  const convert = member(error, "toJSON");
  if (isCallable(convert)) {
    const host: { toJSON: () => Detail } = objectOf(error);
    for (const [key, value] of Object.entries<Detail>(
      objectOf(host.toJSON())
    )) {
      result[key] = isError(value) ? String(value) : value;
    }
  }
  return result;
};

/** Send the extra properties that the page put on an error. */
export const extraErrorDataIntegration = (
  options: ExtraErrorDataOptions = {}
): Integration => ({
  name: "ExtraErrorData",
  processEvent(event, hint, client) {
    const error = inspect(hint.originalException);
    if (!isError(error)) {
      return event;
    }
    const { captureErrorCause = true, depth = 3 } = options;
    try {
      const { maxValueLength = 0 } = client.getOptions();
      const data = normalize(
        readError(error, captureErrorCause, maxValueLength),
        depth
      );
      if (!isPlain(data)) {
        return event;
      }
      skipNormalizing(data);
      return {
        ...event,
        contexts: { ...event.contexts, [nameOf(error)]: data },
      };
    } catch {
      // A property or a converter of the page failed.
      return event;
    }
  },
});
