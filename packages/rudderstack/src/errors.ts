import type { Requests } from "./http.js";
import type { ErrorReport, Logger } from "./logger.js";
import { version } from "./settings.js";
import type { Fields } from "./values.js";

interface ErrorSetup {
  /** Details about the browser, the session and the source. */
  details: () => {
    context: Fields;
    pageViewId: string;
    sessionId: number | undefined;
    source: { id: string; name: string | undefined } | undefined;
  };
  logger: Logger;
  writeKey: string;
}

/** A failed request says nothing about a defect. */
const isExpected = (message: string) =>
  message.includes("The request failed") ||
  /A script with the id .* is already loaded\./u.test(message);

const position = /\(?(?<file>\S+?):(?<line>\d+):(?<column>\d+)\)?$/u;
const parseStack = (stack = "") =>
  stack.split("\n").flatMap((text) => {
    const line = text.trim();
    const { column, file, line: number } = position.exec(line)?.groups ?? {};
    if (!file || !number || !column) {
      return [];
    }
    const method = line.startsWith("at ")
      ? /^at (?<name>.+?) \(/u.exec(line)?.groups?.name
      : line.split("@")[0];
    return [
      {
        columnNumber: Number(column),
        file: file.includes("@") ? file.slice(file.indexOf("@") + 1) : file,
        lineNumber: Number(number),
        ...(method && { method }),
      },
    ];
  });

const localHosts = new Set([
  "",
  "127.0.0.1",
  "[::1]",
  "localhost",
  "www.test-host.com",
]);

/** Logs failures. The account can also ask for a report about them. */
export const createReporter = ({ details, logger, writeKey }: ErrorSetup) => {
  const breadcrumbs: Fields[] = [];
  let target: { requests: Requests; url: string } | undefined;

  const createPayload = (error: Error, message: string, category: string) => {
    const { context, pageViewId, sessionId, source } = details();
    const { library, locale, screen, timezone, userAgent } = context;
    const app = { installType: "cdn", version };
    const report = {
      events: [
        {
          app: {
            releaseStage: localHosts.has(location.hostname)
              ? "development"
              : "production",
            type: app.installType,
            version,
          },
          breadcrumbs,
          context: message,
          device: { locale, time: new Date(), userAgent },
          exceptions: [
            {
              errorClass: error.name,
              message,
              stacktrace: parseStack(error.stack),
              type: "browserjs",
            },
          ],
          groupingHash: message,
          metaData: { app: { library }, device: { screen, timezone } },
          request: {
            clientIp: "[NOT COLLECTED]",
            url: location.href.split("?")[0],
          },
          severity: "error",
          severityReason: { type: "handledException" },
          unhandled: false,
          user: {
            id: `${source?.id ?? writeKey}..${sessionId ?? "NA"}..${pageViewId}`,
            name: source?.name ?? "NA",
          },
        },
      ],
      notifier: {
        name: "RudderStack JavaScript SDK",
        url: "git+https://github.com/rudderlabs/rudder-sdk-js.git",
        version,
      },
      payloadVersion: "5",
    };
    return JSON.stringify({
      errors: report,
      message_id: crypto.randomUUID(),
      source: {
        category,
        install_type: app.installType,
        name: "js",
        sdk_version: version,
        write_key: writeKey,
      },
      version: "1",
    });
  };

  const report: ErrorReport = (source, text, error, category = "sdk") => {
    const parts = [text, error?.message].filter(Boolean).join(" - ");
    const message = `${source}:: ${parts}`;
    logger.error(message);
    if (target && !isExpected(message)) {
      target.requests.send(target.url, {
        body: createPayload(error ?? new Error(text), message, category),
        method: "POST",
      });
    }
  };
  return {
    /** Remember what the page did before a failure. */
    leave(name: string) {
      breadcrumbs.push({
        metaData: {},
        name,
        timestamp: new Date(),
        type: "manual",
      });
    },
    report,
    sendTo(requests: Requests, url: string) {
      target = { requests, url };
    },
  };
};
