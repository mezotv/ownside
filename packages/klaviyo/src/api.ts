import { later } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";

export const origin = "https://a.klaviyo.com/";
const retries = 5;
const busy = 429;

const pause = async (signal: AbortSignal, delay: number) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  signal.addEventListener("abort", () => resolve(null), { once: true });
  later(signal, delay, () => resolve(null));
  await promise;
};

interface Message {
  body: string;
  company: string;
  headers: Record<string, string>;
  path: string;
  signal: AbortSignal;
}

/** Repeat a request while the server is busy. */
const repeat = async <Reply extends { status: number }>(
  signal: AbortSignal,
  send: () => Promise<Reply>,
  left = retries,
  delay = 1000 + 1000 * Math.random()
): Promise<Reply> => {
  const reply = await send();
  if (reply.status !== busy || left === 0 || signal.aborted) {
    return reply;
  }
  await pause(signal, delay);
  return signal.aborted ? reply : repeat(signal, send, left - 1, delay);
};

/** Send JSON to any address of Klaviyo's API, and again while the server is busy. */
export const sendJson = async ({
  body,
  headers,
  signal,
  url,
}: {
  body: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  url: string;
}) => {
  const send = () => request({ body, headers, signal, url });
  const reply = await repeat(signal, send);
  // A lost connection gets one more attempt.
  return reply.status === 0 && !signal.aborted ? send() : reply;
};
export const postJson = ({ company, path, ...message }: Message) =>
  sendJson({ ...message, url: `${origin}${path}?company_id=${company}` });

/** The same attempts for the requests that the original sends with fetch. */
export const fetchJson = (
  signal: AbortSignal,
  address: string,
  init: RequestInit
) => repeat(signal, () => fetch(address, { ...init, signal }));

export const jsonHeaders = (revision: string) => ({
  "Content-Type": "application/json",
  "X-Klaviyo-Js-Url": "path",
  "X-Klaviyo-Onsite": "1",
  accept: "application/json",
  revision,
});

export interface Metric {
  event_details?: Fields;
  log_to_metrics_service?: boolean;
  log_to_s3?: boolean;
  log_to_statsd?: boolean;
  metric: string;
  metric_service_event_name?: string;
  statsd_info?: Fields;
}

/** Report how a feature performed, as Klaviyo's own dashboards expect. */
export const reportMetrics = (
  signal: AbortSignal,
  company: string,
  group: string,
  events: Metric[]
) =>
  request({
    body: JSON.stringify({ events, metric_group: group }),
    headers: { "Content-Type": "application/json", accept: "application/json" },
    signal,
    url: `${origin}onsite/track-analytics?company_id=${company}`,
  });
