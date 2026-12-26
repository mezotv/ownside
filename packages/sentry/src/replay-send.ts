import { cleanEnvelope } from "./addresses.js";
import type { Client } from "./client.js";
import { dsnToString } from "./dsn.js";
import type { Envelope, EnvelopeHeaders } from "./envelope.js";
import type { SentryEvent } from "./events.js";
import { byteLength } from "./normalize.js";
import { prepareEvent } from "./prepare.js";
import { updateRateLimits } from "./transport.js";

export const unableToSend = "Unable to send Replay";
const baseInterval = 5000;
const mostRetries = 3;
const firstTry = { count: 0, interval: baseInterval };

/** One part of a replay, ready to send. */
export interface ReplaySegment {
  bytes: string | Uint8Array<ArrayBuffer>;
  errorIds: string[];
  traceIds: string[];
  segmentNames: string[];
  urls: string[];
  id: string;
  segmentId: number;
  sampled: "session" | "buffer" | false;
  /** Milliseconds. */
  start: number;
  end: number;
}
/** Sending this replay again cannot succeed. */
export class ReplayRefusedError extends Error {
  readonly reason: "invalid" | "ratelimit_backoff" | "send_error";
  constructor(message: string, reason: ReplayRefusedError["reason"]) {
    super(message);
    this.name = "ReplayRefusedError";
    this.reason = reason;
  }
}

const withHeader = (segmentId: number, bytes: ReplaySegment["bytes"]) => {
  const header = `${JSON.stringify({ segment_id: segmentId })}\n`;
  if (!(bytes instanceof Uint8Array)) {
    return header + bytes;
  }
  const start = new TextEncoder().encode(header);
  const joined = new Uint8Array(start.length + bytes.length);
  joined.set(start);
  joined.set(bytes, start.length);
  return joined;
};

const prepare = async (client: Client, segment: ReplaySegment) => {
  const { hub } = client;
  const event: SentryEvent = {
    error_ids: segment.errorIds,
    replay_id: segment.id,
    replay_start_timestamp: segment.start / 1000,
    replay_type: String(segment.sampled),
    segment_id: segment.segmentId,
    segment_names: segment.segmentNames,
    timestamp: segment.end / 1000,
    trace_ids: segment.traceIds,
    type: "replay_event",
    urls: segment.urls,
  };
  const hint = {
    event_id: segment.id,
    integrations: client.getIntegrationNames(),
  };
  client.emit("preprocessEvent", event, hint);
  const prepared = await prepareEvent(
    client,
    event,
    hint,
    hub.scope,
    hub.isolationScope
  );
  if (!prepared) {
    return;
  }
  client.emit("postprocessEvent", prepared, hint);
  const { name, settings, version } = client.getSdkMetadata()?.sdk ?? {};
  const { sdkProcessingMetadata: _internal, ...rest } = prepared;
  return {
    ...rest,
    platform: rest.platform || "javascript",
    sdk: {
      ...rest.sdk,
      name: name || "sentry.javascript.unknown",
      settings,
      version: version || "0.0.0",
    },
  };
};

const request = async (client: Client, segment: ReplaySegment) => {
  const transport = client.getTransport();
  const dsn = client.getDsn();
  if (!transport || !dsn || !segment.sampled) {
    return;
  }
  const event = await prepare(client, segment);
  if (!event || !client.enabled) {
    return;
  }
  const headers: EnvelopeHeaders = {
    event_id: event.event_id,
    sdk: { name: event.sdk.name, version: event.sdk.version },
    sent_at: new Date().toISOString(),
  };
  if (client.getOptions().tunnel) {
    headers.dsn = dsnToString(dsn);
  }
  const data = withHeader(segment.segmentId, segment.bytes);
  const length = data instanceof Uint8Array ? data.length : byteLength(data);
  const envelope: Envelope = [
    headers,
    [
      [{ type: "replay_event" }, event],
      [{ length, type: "replay_recording" }, data],
    ],
  ];
  const response = await transport.send(cleanEnvelope(envelope, client));
  const limits = updateRateLimits({}, response);
  if ((limits.replay || limits.all || 0) > Date.now()) {
    throw new ReplayRefusedError("Rate limit hit", "ratelimit_backoff");
  }
  const { statusCode } = response;
  if (statusCode !== undefined && (statusCode < 200 || statusCode >= 300)) {
    throw new ReplayRefusedError(
      `Transport returned status code ${statusCode}`,
      "send_error"
    );
  }
};

/** Wait, but not longer than the client is open. */
const pause = async (milliseconds: number, client: Client) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const timer = setTimeout(resolve, milliseconds, true);
  const forgetClose = client.on("close", () => resolve(false));
  await promise;
  clearTimeout(timer);
  forgetClose();
};

/**
 * Send one segment. Network failures are tried again up to three times, unless
 * the client was closed.
 */
export const sendSegment = async (
  client: Client,
  segment: ReplaySegment,
  onError: (error: Error) => void,
  retry = firstTry
): Promise<void> => {
  if (segment.bytes.length === 0 || !client.enabled) {
    return;
  }
  try {
    await request(client, segment);
  } catch (error) {
    if (error instanceof ReplayRefusedError) {
      throw error;
    }
    client.hub.isolationScope.setContext("Replays", {
      _retryCount: retry.count,
    });
    onError(new Error(unableToSend, { cause: error }));
    if (!client.enabled) {
      return;
    }
    if (retry.count >= mostRetries) {
      throw new Error(`${unableToSend} - max retries exceeded`, {
        cause: error,
      });
    }
    const count = retry.count + 1;
    const interval = retry.interval * count;
    await pause(interval, client);
    await sendSegment(client, segment, onError, { count, interval });
  }
};
