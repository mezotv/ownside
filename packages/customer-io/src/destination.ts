import type { AnalyticsClient } from "@ownside/analytics-js/client";
import type { EventContext } from "@ownside/analytics-js/context";
import {
  adReferrer,
  ampId,
  referrerKey,
} from "@ownside/analytics-js/enrichment";
import { createPayload } from "@ownside/analytics-js/payload";
import { everyEvent } from "@ownside/analytics-js/plugin";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { readCampaign } from "@ownside/analytics-js/query";
import { redelivery } from "@ownside/analytics-js/redelivery";
import { persistQueue, RetryQueue } from "@ownside/analytics-js/retry-queue";
import { cookieStore } from "@ownside/analytics-js/stores";
import { isOffline } from "@ownside/analytics-js/timing";
import { fieldsOf, isFields, textOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";

import { createBatch } from "./batch.js";
import {
  deviceDeleted,
  deviceDelivery,
  DeviceOrder,
  isDeviceEvent,
  outcomes,
} from "./device-events.js";
import { isTemporary, post } from "./request.js";

export const destinationName = "Customer.io Data Pipelines";
export const defaultHost = "cdp.customer.io/v1";

/** Describe the browser and the campaign in the payload, not in the event. */
const describeBrowser = (
  context: Fields,
  library: { name: string; version: string },
  persist: boolean
) => {
  const { search } = location;
  context.userAgent = navigator.userAgent;
  context.locale ??= navigator.language;
  context.library ||= { ...library };
  if (search) {
    context.campaign ||= readCampaign(search);
  }
  const store = persist ? cookieStore() : undefined;
  const referrer = adReferrer(search) ?? store?.get(referrerKey);
  if (isFields(referrer)) {
    context.referrer = { ...fieldsOf(context.referrer), ...referrer };
    store?.set(referrerKey, referrer);
  }
  const id = ampId();
  if (id) {
    context.amp = { id };
  }
};

/** Set once the destination exists. */
interface Redelivery {
  schedule?: () => void;
}
export interface DestinationSetup {
  library: { name: string; version: string };
  /** The part of the account that belongs to this destination. */
  settings: Fields;
}

/** Send events to Customer.io and keep those that fail for later. */
export const dataPipelines = (
  client: AnalyticsClient,
  { library, settings }: DestinationSetup
): Plugin<AnalyticsClient> => {
  const { options, signal } = client;
  const persist = !options.disableClientPersistence;
  const host = `${textOf(settings.protocol) ?? "https"}://${
    textOf(settings.apiHost) ?? defaultHost
  }`;
  const queue = new RetryQueue(client.queue.queue.maxAttempts, signal);
  const inFlight = new Set<EventContext>();
  const saved = persist
    ? persistQueue(
        queue,
        `dest-${destinationName.replaceAll(" ", "-")}`,
        signal,
        undefined,
        () => [...inFlight]
      )
    : undefined;
  const batch = createBatch(host, settings, signal);
  const { config } = fieldsOf(settings.deliveryStrategy);
  const keepalive = Boolean(fieldsOf(config).keepalive);
  const order = new DeviceOrder();
  const retry: Redelivery = {};

  const wait = (context: EventContext) => {
    if (order.isStale(context)) {
      return;
    }
    if (isDeviceEvent(context)) {
      client.emit(deviceDelivery, context);
    }
    if (!queue.pushWithBackoff(context)) {
      context.log("debug", "Dropped after the last delivery attempt", {
        attempts: queue.attempts(context),
      });
    }
    retry.schedule?.();
  };

  /** A device has to be accepted. Only a deletion can be refused for good. */
  const settleDevice = (context: EventContext, { ok, status }: Response) => {
    const refused =
      context.event.event === deviceDeleted &&
      status >= 400 &&
      status < 500 &&
      !isTemporary(status);
    if (!ok && !refused) {
      throw new Error("Customer.io did not accept the web push device");
    }
    if (ok) {
      outcomes.accept(context);
    } else {
      outcomes.refuse(context);
    }
    client.emit(deviceDelivery, context);
  };

  const settle = async (context: EventContext, request: Promise<Response>) => {
    try {
      const response = await request;
      if (isTemporary(response.status)) {
        throw new Error(`Customer.io answered ${response.status}`);
      }
      if (isDeviceEvent(context)) {
        settleDevice(context, response);
      }
      saved?.acknowledge(context);
    } catch {
      if (!signal.aborted) {
        wait(context);
      }
    } finally {
      inFlight.delete(context);
    }
  };

  const withdraw = (matches: (context: EventContext) => boolean) => {
    const main = client.queue.queue.remove(matches);
    for (const context of main) {
      client.queue.emit("flush", context, false);
    }
    const sending = [...inFlight].filter(matches);
    for (const context of sending) {
      inFlight.delete(context);
    }
    return [...queue.remove(matches), ...main, ...sending];
  };

  const describe = (context: EventContext) => {
    const payload = createPayload(
      client,
      context,
      destinationName,
      settings,
      false
    );
    if (context.event.anonymousId === null && payload.userId) {
      payload.anonymousId = null;
    }
    describeBrowser(
      fieldsOf(payload.context),
      library,
      persist && !signal.aborted
    );
    return payload;
  };

  const plugin: Plugin<AnalyticsClient> = {
    isLoaded: () => true,
    load: () => Promise.resolve(),
    name: destinationName,
    type: "after",
    version: "0.1.0",
    ...everyEvent(async (context) => {
      order.supersede(context, withdraw);
      if (order.isStale(context)) {
        return context;
      }
      const isDevice = isDeviceEvent(context);
      if (isOffline()) {
        if (isDevice) {
          client.emit(deviceDelivery, context);
        }
        queue.push(context);
        retry.schedule?.();
        return context;
      }
      inFlight.add(context);
      const payload = describe(context);
      if (batch && !isDevice) {
        await batch.add(payload, (request) => settle(context, request));
        inFlight.delete(context);
      } else {
        const address = `${host}/${context.event.type.charAt(0)}`;
        const body = JSON.stringify(payload);
        await settle(
          context,
          post(address, body, isDevice || keepalive, signal)
        );
      }
      return context;
    }),
  };
  if (batch) {
    plugin.flush = batch.flush;
  }
  retry.schedule = redelivery(queue, plugin, {
    delay: () => 5000 * Math.random(),
    signal,
  });
  if (queue.todo) {
    retry.schedule();
  }
  return plugin;
};
