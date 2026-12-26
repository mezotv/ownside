import { later } from "@ownside/core/client";

import type { RecordedEvent } from "./encoder.js";
import type { Enrichment } from "./enrich.js";
import type { EventObserver, Sink } from "./sink.js";
import { isThirdParty } from "./third-parties.js";

const slowRequest = 10_000;
const mostInputs = 50;
const context = 10;
const wootricUrl = "https://production.wootric.com/responses";
const ignoredHosts = [
  "segment.io",
  "statuspage.io",
  "getbeamer.com",
  "wootric.com",
  "hubspot.com",
];

/** Report requests that stay open while the visitor keeps acting on the page. */
export const createSlowNetwork = (
  { open, state }: Enrichment,
  sink: Sink,
  signal: AbortSignal
): EventObserver => {
  // A request waits for the first action after its start.
  const tracked = new Map<string, number | undefined>();
  const isTracked = (id: string) => {
    const url = open.get(id)?.url;
    if (!url) {
      return true;
    }
    const parts = url.split("/");
    const host = parts.length >= 3 ? (parts[2] ?? "") : (url[0] ?? "");
    if (location.hostname && host.includes(location.hostname)) {
      return true;
    }
    return (
      (state.allowsThirdParties || !isThirdParty(url)) &&
      ignoredHosts.every((ignored) => !host.includes(ignored))
    );
  };
  const report = (id: string) => {
    const request = open.get(id);
    const frustrationTime = tracked.get(id);
    if (!request || frustrationTime === undefined) {
      return;
    }
    tracked.delete(id);
    sink.add(
      "browser.FrustratingNetworkEvent",
      () => ({
        browserHref: request.browserHref,
        frustrationTime,
        graphqlName: request.operationName,
        graphqlType: request.operationType,
        method: request.method,
        networkRequestEventId: id,
        url: request.url,
      }),
      { time: request.time }
    );
  };
  const noteAction = (time: number) => {
    for (const [id, action] of tracked) {
      const request = open.get(id);
      if (!request || time <= request.time || action !== undefined) {
        continue;
      }
      tracked.set(id, time);
      if (Date.now() - request.time >= slowRequest) {
        report(id);
      }
    }
  };
  return {
    isReady: () => true,
    observe({ data, time, type }: RecordedEvent) {
      const id = String(data.reqId);
      if (type === "network.RequestEvent") {
        if (isTracked(id)) {
          tracked.set(id, undefined);
          later(signal, slowRequest, () => report(id));
        }
      } else if (type === "network.ResponseEvent") {
        tracked.delete(id);
      } else if (
        type === "browser.ScrollEvent" ||
        (type === "browser.MouseEvent" &&
          (data.eventType === "CLICK" || data.eventType === "MOUSEMOVE"))
      ) {
        noteAction(time);
      }
    },
  };
};

/** Report input that was redacted from the recording and then sent in a request. */
export const createAudit = (sink: Sink) => {
  const inputs = new Map<number, string>();
  let isEnabled = false;
  return {
    add(nodeID: number, value: string) {
      if (!isEnabled) {
        return;
      }
      if (!inputs.has(nodeID) && inputs.size >= mostInputs) {
        const [oldest] = inputs.keys();
        inputs.delete(oldest ?? 0);
      }
      inputs.set(nodeID, value);
    },
    get isEnabled() {
      return isEnabled;
    },
    match(body: string, reqId: string) {
      if (!isEnabled) {
        return;
      }
      for (const matchedItem of inputs.values()) {
        const matchIndex = matchedItem ? body.indexOf(matchedItem) : -1;
        if (matchIndex !== -1) {
          const source = body.slice(
            Math.max(0, matchIndex - context),
            matchIndex + matchedItem.length + context
          );
          sink.add("browser.PIIExposureEvent", () => ({
            redactedInputContext: { matchIndex, matchedItem, reqId, source },
          }));
          return;
        }
      }
    },
    reset() {
      isEnabled = false;
      inputs.clear();
    },
    start() {
      isEnabled = true;
    },
  };
};

/** Report an answer that the page sends to a Wootric survey. */
export const reportSurveyAnswer = (url: string, sink: Sink) => {
  if (!url.startsWith(wootricUrl)) {
    return;
  }
  const { searchParams } = new URL(url);
  const surveyID = searchParams.get("survey[unique_link]");
  if (surveyID) {
    sink.add("browser.NPSEvent", () => ({
      feedback: "",
      provider: "WOOTRIC",
      score: Number(searchParams.get("response[score]") ?? 0),
      surveyID,
    }));
  }
};
