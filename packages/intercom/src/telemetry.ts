import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import { build } from "./build.js";

export interface Trace {
  appId: string;
  base: string;
  ended: number;
  interaction: string | undefined;
  nested: boolean;
  requestId: string | undefined;
  started: number;
  status: number;
  statusText: string;
  url: string;
}

const text = (key: string, stringValue: string) => ({
  key,
  value: { stringValue },
});
const count = (key: string, intValue: number) => ({ key, value: { intValue } });
const decimal = (key: string, doubleValue: number) => ({
  key,
  value: Number.isInteger(doubleValue)
    ? { intValue: doubleValue }
    : { doubleValue },
});
const hexId = (length: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
const nanoseconds = (time: number) =>
  `${Math.round(performance.timeOrigin + time)}000000`;

const encodeTrace = (trace: Trace) => {
  const now = performance.now();
  const { host, protocol } = new URL(trace.url);
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            text("service.name", "messenger"),
            text("telemetry.sdk.language", "webjs"),
            text("telemetry.sdk.name", "opentelemetry"),
            text("telemetry.sdk.version", "1.30.1"),
            text("service.version", build),
            text("service_name", "messenger"),
            text("sluginator_run_id", "5285880"),
          ],
          droppedAttributesCount: 0,
        },
        scopeSpans: [
          {
            scope: {
              name: "@opentelemetry/instrumentation-xml-http-request",
              version: "0.57.2",
            },
            spans: [
              // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
              {
                // The service groups messenger traces by this prefix.
                traceId: `66696e00${hexId(12)}`,
                spanId: hexId(8),
                ...(trace.nested ? { parentSpanId: hexId(8) } : null),
                name: "POST",
                kind: 3,
                startTimeUnixNano: nanoseconds(trace.started),
                endTimeUnixNano: nanoseconds(trace.ended),
                attributes: [
                  text("http.method", "POST"),
                  text("http.url", trace.url),
                  text("app_id", trace.appId),
                  ...(trace.interaction
                    ? [text("fin.interaction_mode", trace.interaction)]
                    : []),
                  decimal(
                    "_internal.clock_drift",
                    Date.now() - performance.timeOrigin - now
                  ),
                  decimal("_internal.span_sent_system_time", Date.now()),
                  decimal("_internal.span_sent_monotonic_time", now),
                  ...(trace.requestId
                    ? [text("request_id", trace.requestId)]
                    : []),
                  decimal("network.fetchStart_ms", trace.started),
                  decimal("network.responseEnd_ms", trace.ended),
                  count("http.response_content_length", 0),
                  count("http.status_code", trace.status),
                  text("http.status_text", trace.statusText),
                  text("http.host", host),
                  text("http.scheme", protocol.replace(":", "")),
                  text("http.user_agent", navigator.userAgent),
                ],
                droppedAttributesCount: 0,
                events: [],
                droppedEventsCount: 0,
                status: { code: 0 },
                links: [],
                droppedLinksCount: 0,
              },
            ],
          },
        ],
      },
    ],
  };
};

/** Report how long a message took to send. Intercom batches spans for 5 seconds. */
export const sendTrace = (signal: AbortSignal, trace: Trace) => {
  later(signal, 5000, () => {
    void quietly(
      fetch(
        `${trace.base}/ember/otlp?app_id=${encodeURIComponent(trace.appId)}`,
        {
          body: JSON.stringify(encodeTrace(trace)),
          headers: {
            "Content-Type": "application/json",
            "X-OTLP-SOURCE": "messenger",
          },
          method: "POST",
          signal,
        }
      )
    );
  });
};
