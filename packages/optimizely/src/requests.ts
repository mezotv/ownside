import { randomId } from "@ownside/core/crypto";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { fieldsOf, isFields, isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { PendingEvent } from "./records.js";
import type { Runtime } from "./runtime.js";
import { localData } from "./storage-keys.js";

const endpoint = "https://logx.optimizely.com/v1/events";
const storageName = "pending_events";
const maximum = 1000;
const retryLimit = 3;

const post = async (
  signal: AbortSignal,
  url: string,
  data: string | Fields
) => {
  const body = isText(data) ? data : JSON.stringify(data);
  const headers = { "Content-Type": "text/plain;charset=UTF-8" };
  const { status } = await request({ body, headers, signal, url });
  return status !== 0;
};

const removeOldest = (pending: Record<string, PendingEvent>) => {
  const events = Object.values(pending).toSorted(
    (first, second) => first.timeStamp - second.timeStamp
  );
  for (const { id } of events.slice(
    0,
    Math.max(0, events.length - maximum + 1)
  )) {
    // oxlint-disable-next-line typescript/no-dynamic-delete -- The record keeps the stored form.
    delete pending[id];
  }
};
/** Send an event. One that fails waits in storage for the next pages. */
const sendPending = async (runtime: Runtime, event: PendingEvent) => {
  const { pending, signal } = runtime;
  if (Object.keys(pending).length >= maximum) {
    removeOldest(pending);
  }
  pending[event.id] = event;
  runtime.save("pending");
  const delivered = await post(signal, event.data.url, event.data.data);
  if (signal.aborted) {
    return;
  }
  if (delivered || event.retryCount >= retryLimit) {
    // oxlint-disable-next-line typescript/no-dynamic-delete -- The record keeps the stored form.
    delete pending[event.id];
  } else {
    pending[event.id] = { ...event, retryCount: event.retryCount + 1 };
  }
  runtime.save("pending");
};

export const sendEvents = (runtime: Runtime, data: Fields, beacon: boolean) => {
  if (runtime.signal.aborted) {
    return;
  }
  if (beacon) {
    if (!tryBeacon(endpoint, JSON.stringify(data))) {
      runtime.track(post(runtime.signal, endpoint, data));
    }
    return;
  }
  const id = randomId();
  runtime.track(
    sendPending(runtime, {
      data: { data, method: "POST", url: endpoint },
      id,
      retryCount: 0,
      timeStamp: Date.now(),
    })
  );
};

/** Send what earlier pages could not deliver. */
export const retryPending = (runtime: Runtime) => {
  const stored = parseFields(localData.read(storageName)) ?? {};
  for (const [id, item] of Object.entries(stored)) {
    const value = fieldsOf(item);
    const { data } = fieldsOf(value["data"]);
    if (!isText(data) && !isFields(data)) {
      continue;
    }
    runtime.track(
      sendPending(runtime, {
        // Only the known endpoint can receive events from storage.
        data: { data, method: "POST", url: endpoint },
        id,
        retryCount: Number(value["retryCount"] ?? 0),
        timeStamp: Number(value["timeStamp"] ?? Date.now()),
      })
    );
  }
};
export const savePending = (runtime: Runtime) => {
  const text = JSON.stringify(runtime.pending);
  localData.write(storageName, text);
  runtime.shared.connection?.store(storageName, text);
};
