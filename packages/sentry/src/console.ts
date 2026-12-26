import { addBreadcrumb } from "./breadcrumbs.js";
import { objectOf, isPlain, isPrimitive, isString } from "./detail.js";
import type { Detail, Pattern } from "./detail.js";
import type { Attributes } from "./events.js";
import {
  consoleLevels,
  filterConsole,
  watchConsole,
} from "./instrument-console.js";
import type { ConsoleLevel } from "./instrument-console.js";
import { names } from "./names.js";
import { joinArguments, normalize } from "./normalize.js";
import type { Integration } from "./options.js";
import { captureLog } from "./telemetry.js";
import type { LogLevel } from "./telemetry.js";

const failedAssertion = (text: string) =>
  text ? `Assertion failed: ${text}` : "Assertion failed";
const severityOf = (level: ConsoleLevel) => {
  if (level === "warn") {
    return "warning";
  }
  return level === "assert" || level === "trace" ? "log" : level;
};

/** Record console calls as breadcrumbs. */
export const consoleIntegration = (
  options: { levels?: ConsoleLevel[]; filter?: Pattern[] } = {}
): Integration => ({
  name: "Console",
  setup(client) {
    const { hub } = client;
    const { filter = [], levels = consoleLevels } = options;
    const listed = new Set<ConsoleLevel>(levels);
    const stop = watchConsole(hub, ({ args, level }) => {
      const failed = level === "assert" && args[0] === false;
      if (
        hub.client !== client ||
        !listed.has(level) ||
        (level === "assert" && !failed)
      ) {
        return;
      }
      const shown = failed ? args.slice(1) : args;
      const text = joinArguments(shown);
      addBreadcrumb(
        hub,
        {
          category: "console",
          data: { arguments: shown, logger: "console" },
          level: severityOf(level),
          message: failed
            ? failedAssertion(shown.length > 0 ? text : "")
            : text,
        },
        { input: args, level }
      );
    });
    client.on("close", stop);
    filterConsole(hub, filter);
  },
});

/** Send console calls as structured logs. */
export const consoleLoggingIntegration = (
  options: { levels?: ConsoleLevel[] } = {}
): Integration => ({
  name: "ConsoleLogs",
  setup(client) {
    const { hub } = client;
    const { normalizeDepth = 3, normalizeMaxBreadth = 1000 } =
      client.getOptions();
    const listed = new Set<ConsoleLevel>(options.levels ?? consoleLevels);
    const copy = (value: Detail) =>
      normalize(value, normalizeDepth, normalizeMaxBreadth);
    const join = (values: Detail[]) =>
      values
        .map((value) =>
          isPrimitive(value) ? String(value) : JSON.stringify(copy(value))
        )
        .join(" ");
    const parametersOf = (values: Detail[]): Attributes =>
      Object.fromEntries(
        values.map((value, index) => [
          `sentry.message.parameter.${index}`,
          copy(value),
        ])
      );
    const describe = ([first, ...rest]: Detail[]): Attributes => {
      if (isPlain(first)) {
        const extra = isString(rest[0]) ? rest.slice(1) : rest;
        return { ...objectOf(copy(first)), ...parametersOf(extra) };
      }
      // A format string such as "%s" explains its values itself.
      if (isString(first) && rest.length > 0 && !/%[sdifocO]/u.test(first)) {
        const slots = rest.map(() => "{}").join(" ");
        return {
          "sentry.message.template": `${first} ${slots}`,
          ...parametersOf(rest),
        };
      }
      return {};
    };
    const origin = { [names.origin]: "auto.log.console" };
    const stop = watchConsole(hub, ({ args, level }) => {
      if (hub.client !== client || !listed.has(level)) {
        return;
      }
      if (level === "assert") {
        if (!args[0]) {
          const message = failedAssertion(join(args.slice(1)));
          captureLog(hub, { attributes: origin, level: "error", message });
        }
        return;
      }
      const isLog = level === "log";
      const logLevel: LogLevel = isLog ? "info" : level;
      captureLog(hub, {
        attributes: { ...origin, ...describe(args) },
        level: logLevel,
        message: join(args),
        severityNumber: isLog ? 10 : undefined,
      });
    });
    client.on("close", stop);
  },
});
