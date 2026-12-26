import { isPresent, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { describeValue } from "../describe.js";
import { aroundCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { readStack } from "./stack.js";

const feature = 3;
const longestMessage = 1000;
const longestFile = 100;
const levels = ["assert", "error", "info", "log", "trace", "warn"] as const;

interface Failure {
  error?: Value;
  file?: string | undefined;
  line?: number | undefined;
  message?: string | undefined;
  prefix: string;
}

const isError = (value: Value): value is Value & Error =>
  Object.prototype.toString.call(value) === "[object Error]";

const messageOf = (error: Value) => {
  try {
    return isPresent(error) ? String(error) : undefined;
  } catch {
    // The value cannot be written as text.
  }
};

const watchErrors = ({ listen, page, record, scrub, view }: Scope) => {
  const report = ({ error, file = "", line, message, prefix }: Failure) => {
    if (page.messages.allows()) {
      const text = messageOf(error) || message;
      const { stack } = isError(error) ? error : {};
      record(kinds.error, [
        `${prefix} ${scrub.log(describeValue(text, longestMessage))}`,
        scrub.log(file.slice(0, longestFile)),
        line ?? -1,
        ...(isText(stack) ? readStack(stack, scrub.log) : []),
      ]);
    }
  };
  listen(view, ["error"], (event) => {
    // SAFETY: Failed resources use the same type, but their events lack these fields.
    const { error, filename, lineno, message } = event as Partial<ErrorEvent>;
    if (error !== undefined || message !== undefined || filename || lineno) {
      report({
        error,
        file: filename,
        line: lineno,
        message,
        prefix: "Uncaught",
      });
    }
  });
  listen(view, ["unhandledrejection"], (event) => {
    // SAFETY: Only this event has this type.
    const { reason } = event as PromiseRejectionEvent;
    report({
      line: 0,
      prefix: "Uncaught (in promise)",
      ...(isError(reason)
        ? { error: reason }
        : { message: describeValue(reason, longestMessage) }),
    });
  });
};

/** Record what the page writes to its console, and errors that nothing handles. */
export const watchConsole: CreateWatcher = (scope) => {
  const { page, record, signal, view } = scope;
  const restores: (() => void)[] = [];
  const write = (level: string, values: Value[]) => {
    const event =
      values.length > 0 ? page.messages.describe(level, values) : undefined;
    if (event) {
      record(event.Kind, event.Args, event.resolve);
    }
  };
  const start = () => {
    const hooks = {
      cleanup: (restore: () => void) => {
        restores.push(restore);
      },
      guard: scope.guard,
    };
    record(kinds.features, [feature, true]);
    for (const level of levels) {
      aroundCall(hooks, view.console, level, (_console, args) => {
        // SAFETY: The description accepts whatever the page logs.
        const values = args as Value[];
        const [first, ...rest] = values;
        if (level !== "assert") {
          write(level, values);
        } else if (!first) {
          write(level, rest);
        }
      });
    }
  };
  const stop = () => {
    for (const restore of restores.splice(0).toReversed()) {
      restore();
    }
  };
  const isWatched = Boolean(page.settings.flags.ConsoleWatcher);
  if (isWatched) {
    watchErrors(scope);
    start();
  }
  page.messages.onWatch((enabled) => {
    if (!signal.aborted) {
      stop();
      if (enabled) {
        start();
      }
    }
  });
  scope.cleanup(stop);
};
