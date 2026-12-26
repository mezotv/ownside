import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { parseFields } from "@ownside/core/values";

import { isEmpty } from "./checks.js";
import type { DeliveryRequest } from "./types.js";

const prefix = "tgt:tlm:";
const area = "localStorage";
const indexAt = (name: "lower" | "upper") => {
  const index = Number(readStorage(area, prefix + name) ?? Number.NaN);
  return Number.isNaN(index) ? -1 : index;
};
const rounded = (value: number) => Number(value.toFixed(2));
const roundedMembers = (values: Record<string, number>): Fields =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value)
      .map(([name, value]) => [name, rounded(value)])
  );

const featuresOf = ({ execute, prefetch }: DeliveryRequest): Fields => {
  const counts = {
    executeMboxCount: execute?.mboxes?.length,
    prefetchMboxCount: prefetch?.mboxes?.length,
    prefetchViewCount: prefetch?.views?.length,
  };
  return {
    ...(execute?.pageLoad && { executePageLoad: true }),
    ...Object.fromEntries(Object.entries(counts).filter(([, count]) => count)),
    decisioningMethod: "server-side",
  };
};

/** Network times of a finished request, as far as the browser shares them. */
const timingsOf = (address: string, size: number): Fields | undefined => {
  const entry = performance
    .getEntriesByType("resource")
    .find(({ name }) => name.endsWith(address));
  if (!(entry instanceof PerformanceResourceTiming)) {
    return;
  }
  const {
    connectEnd,
    domainLookupEnd,
    domainLookupStart,
    encodedBodySize,
    requestStart,
    responseEnd,
    responseStart,
    secureConnectionStart,
  } = entry;
  return roundedMembers({
    dns: domainLookupStart && domainLookupEnd - domainLookupStart,
    download: responseStart && responseEnd - responseStart,
    responseSize: encodedBodySize || size,
    timeToFirstByte: responseStart && responseStart - requestStart,
    tls: secureConnectionStart && connectEnd - secureConnectionStart,
  });
};

export interface Delivery {
  address: string;
  execution: number;
  parsing: number;
  request: DeliveryRequest;
  requestId: string;
  size: number;
  token?: string | undefined;
}

/** Speed measurements wait in local storage and leave with the next request. */
export const createTelemetry = (enabled: boolean, signal: AbortSignal) => {
  const add = (requestId: string | number, entry: Fields) => {
    if (!enabled || signal.aborted) {
      return;
    }
    const index = indexAt("upper") + 1;
    const text = JSON.stringify({ ...entry, requestId, timestamp: Date.now() });
    writeStorage(area, `${prefix}upper`, String(index));
    writeStorage(area, prefix + String(index), text);
  };
  return {
    addDelivery(delivery: Delivery) {
      const { address, execution, parsing, request, requestId, size, token } =
        delivery;
      const timings = timingsOf(address, size);
      add(requestId, {
        execution: rounded(execution),
        parsing: rounded(parsing),
        ...(timings && { request: timings }),
        ...(token && { telemetryServerToken: token }),
        features: featuresOf(request),
        mode: "local",
      });
    },
    addRendering: (id: number, execution: number) =>
      add(id, { execution: rounded(execution) }),
    addServerState: (requestId = "") => add(requestId, {}),
    /** Hand over everything that waits, newest first. */
    take(): Fields | undefined {
      const newest = indexAt("upper");
      if (isEmpty(readStorage(area, prefix + String(newest)))) {
        return;
      }
      // Target reads the index 0 as "none", so the first entry waits for a second one.
      const upper = newest || -1;
      const lower = indexAt("lower") || -1;
      const entries: Fields[] = [];
      for (let index = upper; index > lower; index -= 1) {
        const key = prefix + String(index);
        const entry = parseFields(readStorage(area, key));
        writeStorage(area, key, null);
        if (entry) {
          entries.push(entry);
        }
      }
      writeStorage(area, `${prefix}lower`, String(upper));
      return { entries };
    },
  };
};
export type Telemetry = ReturnType<typeof createTelemetry>;

export const forgetTelemetry = () => {
  try {
    for (const key of Object.keys(globalThis[area])) {
      if (key.startsWith("tgt:")) {
        writeStorage(area, key, null);
      }
    }
  } catch {
    // The browser can deny access to storage.
  }
};
