import { inspect, member, textMember } from "./detail.js";
import type { Loose } from "./detail.js";
import type { Hub } from "./hub.js";
import type { Integration } from "./options.js";

export type ReportType = "crash" | "deprecation" | "intervention";
export interface ReportingObserverOptions {
  types?: ReportType[];
}

/** Report fields are getters of the prototype, which a plain copy leaves out. */
const readBody = (body: ReportBody) => {
  const result: Loose = {};
  for (const key in body) {
    if (key in body) {
      result[key] = member(inspect(body), key);
    }
  }
  return result;
};
const describe = (type: string | undefined, body?: ReportBody | null) => {
  const text = (key: string) => textMember(inspect(body), key) ?? "";
  const details =
    type === "crash"
      ? `${text("crashId")} ${text("reason")}`.trim()
      : text("message");
  return details || "No details available";
};

const send = (hub: Hub, { body, type, url }: Report) => {
  hub.withScope((scope) => {
    scope.setExtra("url", url);
    if (body) {
      scope.setExtra("body", readBody(body));
    }
    scope.captureMessage(
      `ReportingObserver [${type}]: ${describe(type, body)}`
    );
  });
};

/** Send the browser's reports on crashes, deprecations and interventions. */
export const reportingObserverIntegration = (
  options: ReportingObserverOptions = {}
): Integration => ({
  name: "ReportingObserver",
  setup(client) {
    const { hub } = client;
    const { types = ["crash", "deprecation", "intervention"] } = options;
    hub.topics.once("reports", () => {
      if (!("ReportingObserver" in globalThis)) {
        return;
      }
      const observer = new ReportingObserver(
        (reports) => {
          if (hub.client?.getIntegrationByName("ReportingObserver")) {
            for (const report of reports) {
              send(hub, report);
            }
          }
        },
        { buffered: true, types }
      );
      observer.observe();
      hub.onDispose(() => observer.disconnect());
    });
  },
});
