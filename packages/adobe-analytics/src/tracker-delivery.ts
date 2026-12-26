import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { isText, listOf, parseFields, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { calledWith } from "./jsonp.js";
import type { Page } from "./page.js";
import { positive } from "./tracker-query.js";
import { textIn } from "./tracker-types.js";
import type { Overrides, Tracker } from "./tracker-types.js";

const longestAddress = 2047;
const longestBeacon = 64_000;
const giveUp = 5000;
const pause = 500;

type Area = "localStorage" | "sessionStorage";

const requestImage = async (address: string) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const element = new Image();
  element.addEventListener("load", () => resolve(true));
  element.addEventListener("error", () => resolve(false));
  element.addEventListener("abort", () => resolve(false));
  element.src = address;
  return await promise;
};

export interface DeliveryEvents {
  /** A request left the browser, or failed to. */
  finished: () => void;
  received: (data: Fields) => void;
  sent: (address: string) => void;
}

/** The storage key of the requests that wait for a connection. */
export const queueNameOf = (
  { storageFilename, visitorNamespace }: Overrides,
  account: string
) => `${textIn(storageFilename)}-${visitorNamespace}${account}`;

/** Send requests one after the other, and keep them while the visitor is offline. */
export const createDelivery = (
  { host, later, remember, signal, track }: Page,
  tracker: Tracker,
  { finished, received, sent }: DeliveryEvents
) => {
  let queue: string[] | undefined;
  let inFlight = false;
  let buffering = false;
  let offline = false;
  let scheduled = false;
  let lastStart = 0;
  let lastResponse: number | undefined;

  const key = () => {
    const name = queueNameOf(tracker, tracker.account);
    remember(name);
    return name;
  };
  const areaOf = (area: Area) => {
    try {
      return host[area];
    } catch {
      if (tracker.debugTracking) {
        tracker.log(`${area} is not available`);
      }
    }
  };
  const stored = (area: Area) =>
    listOf(parseValue(areaOf(area)?.getItem(key()))).filter(isText);
  const store = (area: Area, addresses: string[]) => {
    try {
      areaOf(area)?.setItem(key(), JSON.stringify(addresses));
    } catch {
      // A full or blocked store only loses the offline copy.
    }
  };
  const persists = () =>
    Boolean(tracker.trackOffline && tracker.storageFilename);
  const limitQueue = (addresses: string[]) => {
    if (tracker.trackOffline) {
      const limit = positive(tracker.offlineLimit, 10);
      addresses.splice(0, Math.max(0, addresses.length - limit));
    }
  };
  const save = () => {
    if (persists() && queue) {
      limitQueue(queue);
      store("localStorage", queue);
    }
  };
  const postbacks = () =>
    Boolean(tracker.AudienceManagement?.isReady() || tracker.usePostbacks);
  const identified = () =>
    Boolean(tracker.marketingCloudVisitorID || tracker.analyticsVisitorID);

  const xhr = async (address: string, stop: AbortSignal) => {
    const long = address.length > longestAddress && identified();
    const mark = address.indexOf("?");
    const { status, text } = await request({
      credentials: true,
      signal: stop,
      ...(long
        ? {
            body: address.slice(mark + 1).replace(/&callback=[\w.[\]]+/u, ""),
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            method: "POST",
            url: address.slice(0, mark),
          }
        : { method: "GET", url: address }),
    });
    if (status !== 200) {
      return false;
    }
    const data = parseFields(text) ?? parseFields(calledWith(text));
    return () => {
      if (data && postbacks()) {
        received(data);
      }
    };
  };

  const debug = (address: string) => {
    if (tracker.debugTracking) {
      tracker.log(
        [
          `AppMeasurement Debug: ${address}`,
          ...address.split("&").map((part) => `\t${tracker.unescape(part)}`),
        ].join("\n")
      );
    }
  };
  const throttled = () => {
    const delay = positive(tracker.offlineThrottleDelay, 0);
    return tracker.trackOffline && delay
      ? Math.max(0, delay - (Date.now() - lastStart))
      : 0;
  };
  const line = {
    async deliver(address: string, start: number) {
      const stop = new AbortController();
      const { promise, resolve } = Promise.withResolvers<false>();
      const cancelTimer = later(giveUp, () => {
        stop.abort();
        resolve(false);
      });
      signal.addEventListener("abort", () => stop.abort(), {
        once: true,
        signal: stop.signal,
      });
      const long = identified() && address.length > longestAddress;
      const result = await Promise.race([
        long || postbacks() ? xhr(address, stop.signal) : requestImage(address),
        promise,
      ]);
      cancelTimer();
      line.settle(address, start, Boolean(result));
      if (result && result !== true && !signal.aborted) {
        result();
      }
    },
    next() {
      if (inFlight || signal.aborted) {
        return;
      }
      if (offline) {
        save();
        line.resume(pause);
        return;
      }
      const wait = throttled();
      if (wait) {
        line.resume(wait);
        return;
      }
      const address = queue?.shift();
      if (address) {
        inFlight = true;
        line.send(address);
      }
    },
    resume(delay: number) {
      if (!scheduled) {
        scheduled = true;
        later(delay, () => {
          scheduled = false;
          line.next();
        });
      }
    },
    send(address: string) {
      debug(address);
      const start = Date.now();
      lastStart = start;
      const beacon =
        (address.indexOf("pe=lnk_e") > 0 || tracker.useBeacon) &&
        address.length < longestBeacon;
      if (beacon && "sendBeacon" in navigator) {
        tracker.useBeacon = false;
        line.settle(address, start, tryBeacon(address));
        return;
      }
      track(line.deliver(address, start));
    },
    settle(address: string, start: number, worked: boolean) {
      if (signal.aborted) {
        return;
      }
      inFlight = false;
      if (worked) {
        lastResponse = Date.now() - start;
        sent(address);
        if (persists()) {
          areaOf("localStorage")?.removeItem(key());
        }
        finished();
        line.next();
        return;
      }
      if (tracker.trackOffline || offline) {
        queue?.unshift(address);
      }
      save();
      finished();
      line.resume(pause);
    },
  };
  const enqueue = (address: string) => {
    queue ??= persists() ? stored("localStorage") : [];
    queue.push(address);
    limitQueue(queue);
  };
  const releaseBuffer = () => {
    const held = stored("sessionStorage");
    if (held.length) {
      for (const address of held) {
        enqueue(address);
      }
      areaOf("sessionStorage")?.removeItem(key());
      line.next();
    }
  };

  return {
    buffer(on: boolean) {
      if (!on && buffering) {
        releaseBuffer();
      }
      buffering = on && Boolean(areaOf("sessionStorage"));
    },
    offline(value: boolean) {
      offline = value;
    },
    get pending() {
      return (queue?.length ?? 0) + Number(inFlight);
    },
    get postbacks() {
      return postbacks();
    },
    push(address: string) {
      if (buffering) {
        store("sessionStorage", [...stored("sessionStorage"), address]);
        return;
      }
      releaseBuffer();
      enqueue(address);
      line.next();
    },
    /** The duration of the previous request. It is reported once. */
    takeLastResponse() {
      const value = lastResponse;
      lastResponse = undefined;
      return value;
    },
  };
};
