import { isError } from "./detail.js";
import type { Detail } from "./detail.js";
import type { EventHint, Severity } from "./events.js";
import { markMechanism } from "./exceptions.js";
import type { Hub } from "./hub.js";
import { consoleLevels, watchConsole } from "./instrument-console.js";
import type { ConsoleLevel } from "./instrument-console.js";
import { joinArguments } from "./normalize.js";
import type { Integration } from "./options.js";

export interface CaptureConsoleOptions {
  levels?: ConsoleLevel[];
  /** Whether the events count as handled errors. */
  handled?: boolean;
}

const severities: Partial<Record<ConsoleLevel, Severity>> = {
  debug: "debug",
  error: "error",
  info: "info",
  warn: "warning",
};

const report = (
  hub: Hub,
  args: Detail[],
  level: ConsoleLevel,
  handled: boolean
) => {
  const severity = severities[level] ?? "log";
  const synthetic = new Error("Sentry console");
  hub.withScope((scope) => {
    scope.addEventProcessor((event) => {
      event.logger = "console";
      markMechanism(event, { handled, type: "auto.core.capture_console" });
      return event;
    });
    const captureContext = { extra: { arguments: args }, level: severity };
    const hint: EventHint = { captureContext, syntheticException: synthetic };
    if (level === "assert") {
      const shown = args.slice(1);
      if (!args[0]) {
        scope.setExtra("arguments", shown);
        const text = joinArguments(shown) || "console.assert";
        scope.captureMessage(`Assertion failed: ${text}`, severity, hint);
      }
      return;
    }
    const error = args.find((item) => isError(item));
    if (error) {
      scope.captureException(error, { captureContext });
    } else {
      scope.captureMessage(joinArguments(args), severity, hint);
    }
  });
};

/** Send console calls as events. */
export const captureConsoleIntegration = (
  options: CaptureConsoleOptions = {}
): Integration => ({
  name: "CaptureConsole",
  setup(client) {
    const { hub } = client;
    const { handled = true, levels = consoleLevels } = options;
    const listed = new Set<ConsoleLevel>(levels);
    // The event must not contain a breadcrumb for its own console call.
    const stop = watchConsole(
      hub,
      ({ args, level }) => {
        if (hub.client === client && listed.has(level)) {
          report(hub, args, level, handled);
        }
      },
      true
    );
    client.on("close", stop);
  },
});
