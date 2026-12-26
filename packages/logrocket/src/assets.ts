import { later } from "@ownside/core/client";

import { attributeOf, nameOf } from "./dom.js";
import { guarded, inspect, isString, member } from "./items.js";
import type { Items } from "./items.js";
import type { NetworkRequest, Settings } from "./options.js";
import type { Sink } from "./sink.js";

const loop = 500;
const longestLoad = 10_000;
const keepClosed = 60_000;
const mostOpen = 1000;
const mostKnown = 50_000;
const sources = new Map([
  ["image", ["xlink:href"]],
  ["img", ["src"]],
  ["link", ["href"]],
  ["script", ["src"]],
  ["video", ["src"]],
]);
const elementTypes = new Set(["image", "img", "link", "script", "video"]);
const otherTypes = new Set(["css", "other", "track"]);
export const timingFields = [
  "startTime",
  "duration",
  "workerStart",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "secureConnectionStart",
  "connectEnd",
  "requestStart",
  "finalResponseHeadersStart",
  "responseStart",
  "responseEnd",
  "firstInterimResponseStart",
] as const;

interface Asset {
  duration: number;
  initiatorType: string;
  isNavigation: boolean;
  name: string;
  /** When the element that needs the asset was found. */
  since: number;
  startTime: number;
  status?: number | undefined;
  timing?: Items | undefined;
  transferSize: number;
}
export const readTiming = (
  entry: PerformanceResourceTiming,
  withServer = true
): Items => ({
  ...Object.fromEntries(
    timingFields.map((name) => [name, member(inspect(entry), name)])
  ),
  ...(withServer && {
    serverTiming: entry.serverTiming.map(({ description, duration, name }) => ({
      description,
      duration: Number.isFinite(duration) ? duration : 0,
      name,
    })),
  }),
});

/** Report what the page loads, from resource timing and from the elements in it. */
export const createAssets = (
  sink: Sink,
  { network }: Settings,
  signal: AbortSignal,
  /** Loads before this time, on the clock of the page, were reported already. */
  startAfter = 0
) => {
  const isObserved = network.isEnabled !== false;
  const navigationStart = Math.round(performance.timeOrigin);
  const known = new Set<string>();
  let open: Asset[] = [];
  let closed: Asset[] = [];
  let count = 0;
  let isDomEnabled = false;
  let isStopped = false;
  let generation = 0;
  let timer: (() => void) | undefined;

  const report = (asset: Asset, status: number) => {
    const reqId = `resource-${count}`;
    count += 1;
    const { duration, initiatorType, name, startTime, timing } = asset;
    const isApp = name.startsWith("capacitor:");
    const lasted = isApp ? 10 + Math.floor(Math.random() * 40) : duration;
    const time = startTime + navigationStart;
    sink.add(
      "network.RequestEvent",
      () => ({
        body: {},
        headers: {},
        initiatorType: initiatorType.toUpperCase(),
        method: "GET",
        reqId,
        url: name,
      }),
      { time }
    );
    const isForeign =
      URL.canParse(name) && new URL(name).origin !== location.origin;
    sink.add(
      "network.ResponseEvent",
      () => ({
        body: { transferSize: asset.transferSize },
        duration: lasted,
        headers: {},
        method: "GET",
        reqId,
        responseType: status === 0 && isForeign ? "OPAQUE" : "DEFAULT",
        status,
        ...(timing && { resourceTiming: timing }),
      }),
      { time: time + lasted }
    );
  };
  const remember = (name: string) => {
    known.add(name);
    if (known.size > mostKnown) {
      isStopped = true;
      isDomEnabled = false;
      open = [];
      closed = [];
    }
  };
  const settle = (asset: Asset) => {
    if (isStopped) {
      return;
    }
    const { initiatorType, name, status } = asset;
    if (asset.isNavigation) {
      report(asset, status || 200);
    } else if (elementTypes.has(initiatorType)) {
      if (isDomEnabled) {
        if (closed.some((entry) => entry.name === name)) {
          remember(name);
          return;
        }
        open = open.filter((entry) => entry.name !== name);
        remember(name);
      }
      report(asset, status ?? 200);
    } else if (otherTypes.has(initiatorType)) {
      report(asset, status ?? 200);
    }
  };
  /** The page can change or drop requests before they are recorded. */
  const sanitize = (
    asset: Asset,
    fields: Items,
    use: (request: NetworkRequest) => void
  ) => {
    const request = {
      ...fields,
      body: "",
      headers: {},
      method: "GET",
      reqId: "",
      url: asset.name,
    };
    const apply = async () => {
      const result = network.requestSanitizer?.(request);
      const accepted = result instanceof Promise ? await result : result;
      if (accepted && !signal.aborted) {
        use(accepted);
      }
    };
    const run = async () => {
      try {
        await apply();
      } catch (error) {
        console.error(error);
      }
    };
    if (!network.requestSanitizer) {
      use(request);
      return;
    }
    void run();
  };
  const capture = (entry: PerformanceEntry) => {
    if (!(entry instanceof PerformanceResourceTiming)) {
      return;
    }
    const isNavigation = entry instanceof PerformanceNavigationTiming;
    if (isNavigation && !entry.loadEventEnd) {
      return;
    }
    const asset: Asset = {
      duration: entry.duration || 0,
      initiatorType: isNavigation ? "navigation" : entry.initiatorType,
      isNavigation,
      name: entry.name,
      since: 0,
      startTime: entry.startTime,
      status: isNavigation ? 200 : entry.responseStatus,
      timing: readTiming(entry),
      transferSize: isNavigation ? 0 : entry.transferSize || 0,
    };
    sanitize(
      asset,
      {
        duration: asset.duration,
        entryType: entry.entryType,
        initiatorType: asset.initiatorType,
        name: asset.name,
        startTime: asset.startTime,
      },
      ({ url }) => {
        if (!isStopped) {
          settle({ ...asset, name: url });
        }
      }
    );
  };
  const closeOld = () => {
    const now = Date.now();
    const expired = open.filter(({ since }) => since <= now - longestLoad);
    open = open.filter((entry) => !expired.includes(entry));
    for (const asset of expired) {
      const isApp = asset.name.startsWith("capacitor:");
      report({ ...asset, duration: longestLoad }, isApp ? 200 : 0);
      closed.push(asset);
    }
    closed = closed.filter(({ since }) => since > now - keepClosed);
  };
  const schedule = () => {
    if (isDomEnabled) {
      timer ??= later(signal, loop, () => {
        timer = undefined;
        closeOld();
        schedule();
      });
    }
  };
  const track = (tagName: string, address: string) => {
    if (/^(?:blob|data):/u.test(address) || !isDomEnabled) {
      return;
    }
    const name = URL.canParse(address, document.baseURI)
      ? new URL(address, document.baseURI).href
      : address;
    const now = Date.now();
    const asset: Asset = {
      duration: 0,
      initiatorType: tagName,
      isNavigation: false,
      name,
      since: now,
      startTime: now - navigationStart,
      transferSize: 0,
    };
    const current = generation;
    sanitize(
      asset,
      { initiatorType: tagName, name, startTime: asset.startTime },
      ({ url }) => {
        if (
          !isDomEnabled ||
          generation !== current ||
          known.has(url) ||
          open.some((entry) => entry.name === url)
        ) {
          return;
        }
        closed = closed.filter((entry) => entry.name !== url);
        if (open.length < mostOpen && closed.length < mostOpen) {
          open.push({ ...asset, name: url, since: Date.now() });
        }
      }
    );
  };
  const isRecorded = (element: Element) => {
    const tagName = nameOf(element).toLowerCase();
    return (
      isDomEnabled &&
      (tagName !== "link" || attributeOf(element, "rel") === "stylesheet") &&
      (tagName !== "script" || !element.hasAttribute("nomodule")) &&
      element.parentElement?.nodeName !== "PICTURE"
    );
  };
  return {
    /** Follow the loads of the page until the signal aborts. */
    observe() {
      if (!isObserved || !("PerformanceObserver" in window)) {
        isStopped = true;
        return;
      }
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.startTime < startAfter) {
            continue;
          }
          guarded(() => capture(entry));
        }
      });
      for (const type of ["resource", "navigation"]) {
        guarded(() => observer.observe({ buffered: true, type }));
      }
      signal.addEventListener("abort", () => observer.disconnect(), {
        once: true,
      });
    },
    recordAttribute(element: Element, name: string) {
      const tagName = nameOf(element).toLowerCase();
      const value = attributeOf(element, name);
      if (
        value &&
        sources.get(tagName)?.includes(name) &&
        isRecorded(element)
      ) {
        track(tagName, value);
      }
    },
    recordNode(element: Element, attributes: Items) {
      const tagName = nameOf(element).toLowerCase();
      const value = sources
        .get(tagName)
        ?.map((name) => attributes[name])
        .find(Boolean);
      if (isString(value) && isRecorded(element)) {
        track(tagName, value);
      }
    },
    /** Elements are only followed while the document is recorded. */
    setRecording(isEnabled: boolean) {
      generation += 1;
      isDomEnabled = isEnabled && isObserved && !isStopped;
      if (isDomEnabled) {
        schedule();
      } else {
        open = [];
      }
    },
    stop() {
      isStopped = true;
      isDomEnabled = false;
      timer?.();
    },
  };
};
export type Assets = ReturnType<typeof createAssets>;
