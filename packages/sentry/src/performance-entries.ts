import { timeOrigin } from "./clock.js";
import type { Attributes } from "./events.js";
import type { Hub } from "./hub.js";

interface EventObserverInit extends PerformanceObserverInit {
  durationThreshold?: number;
}
type EntryHandler = (entries: PerformanceEntryList) => void;
const watchers = new WeakMap<Hub, Map<string, Set<EntryHandler>>>();

export const supportsEntries = (type: string) =>
  "PerformanceObserver" in globalThis &&
  PerformanceObserver.supportedEntryTypes.includes(type);

/** Share one observer per entry type between all parts of the SDK. */
export const watchEntries = (hub: Hub, type: string, handler: EntryHandler) => {
  const types = watchers.get(hub) ?? new Map<string, Set<EntryHandler>>();
  watchers.set(hub, types);
  const handlers = types.get(type) ?? new Set();
  handlers.add(handler);
  if (!types.has(type)) {
    types.set(type, handlers);
    if (supportsEntries(type)) {
      const observer = new PerformanceObserver((list) => {
        // Let web vitals of the same frame settle first.
        queueMicrotask(() => {
          for (const each of handlers) {
            each(list.getEntries());
          }
        });
      });
      const init: EventObserverInit = { buffered: true, type };
      if (type === "event") {
        init.durationThreshold = 0;
      }
      observer.observe(init);
      hub.onDispose(() => {
        handlers.clear();
        observer.disconnect();
      });
    }
  }
  return () => {
    handlers.delete(handler);
  };
};

/** Convert a time on the page's clock to seconds since the epoch. */
export const absoluteTime = (time: number) => (timeOrigin() + time) / 1000;

const protocolOf = (text: string) => {
  const [name, version] = text.split("/");
  if (version !== undefined) {
    return { name, version };
  }
  const parts = /^(?<name>\D*)(?<version>\d.*)$/u.exec(text)?.groups;
  if (parts?.version) {
    return {
      name: parts.name === "h" ? "http" : parts.name,
      version: parts.version,
    };
  }
  return { name: text, version: "unknown" };
};

const timingNames = {
  connect_start: "connectStart",
  connection_end: "connectEnd",
  domain_lookup_end: "domainLookupEnd",
  domain_lookup_start: "domainLookupStart",
  fetch_start: "fetchStart",
  redirect_end: "redirectEnd",
  redirect_start: "redirectStart",
  request_start: "requestStart",
  response_end: "responseEnd",
  response_start: "responseStart",
  secure_connection_start: "secureConnectionStart",
  worker_start: "workerStart",
} as const;

/** The network protocol and phase times of a request, as span attributes. */
export const resourceAttributes = (
  entry: PerformanceResourceTiming
): Attributes => {
  const { name, version } = protocolOf(entry.nextHopProtocol);
  const attributes: Attributes = {
    "http.request.time_to_first_byte": entry.responseStart / 1000,
    "network.protocol.name": name,
    "network.protocol.version": version,
  };
  for (const [key, property] of Object.entries(timingNames)) {
    const time = entry[property];
    attributes[`http.request.${key}`] = time ? absoluteTime(time) : time;
  }
  return attributes;
};
