import { later } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { compact, fieldsOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { deserialize, eventCount } from "./behavior-events.js";
import type { Runtime } from "./runtime.js";
import { createState } from "./state.js";
import { categoryOf, isForeign, localData, ownerOf } from "./storage-keys.js";
import { clientVersion } from "./tracker.js";
import { globalValue } from "./urls.js";
import { readData } from "./visitor-data.js";

const endpoint = "https://rum.optimizely.com/rum";
const reportVersion = "1.0";
const sampleRate = 1;

const post = async (runtime: Runtime, report: Fields) => {
  const { status } = await request({
    body: JSON.stringify(report),
    credentials: true,
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    signal: runtime.signal,
    url: endpoint,
  });
  if (status === 0) {
    runtime.log.warn("The performance report could not be sent");
  }
};

const storedEventCount = (runtime: Runtime) =>
  deserialize(readData(runtime, "events")).length +
  deserialize(readData(runtime, "event_queue")).length;
/** Describe the project and this visit, as soon as the client has started. */
const firstReport = (runtime: Runtime): Fields => {
  const { catalog, usage } = runtime;
  const { report } = usage;
  const count = eventCount(runtime);
  const difference = count - storedEventCount(runtime);
  usage.extras["behaviorEventCountDiff"] = difference;
  usage.extras["behaviorEventCountDecreased"] = difference < 0;
  Object.assign(report, {
    account: catalog.accountId,
    clientVersion,
    hasSlave: false,
    numBehaviorEvents: count,
    project: catalog.snippetId || catalog.projectId,
    revision: catalog.revision,
    snippet: catalog.snippetId ?? null,
    v: reportVersion,
    wxhr: true,
  });
  return compact({
    ...report,
    extras: { ...usage.extras, beacon: { cjsTimeout: true } },
    userTimings: {},
  });
};

const paintTimings = () => {
  const entries = performance.getEntriesByType("paint");
  return entries.length
    ? Object.fromEntries(
        entries.map(({ name, startTime }) => [name, Math.round(startTime)])
      )
    : undefined;
};
interface Connection {
  downlink?: number;
  effectiveType?: string;
  rtt?: number;
}
const networkInfo = (): Fields | undefined => {
  if (!("connection" in navigator) || !navigator.connection) {
    return;
  }
  const { downlink, effectiveType, rtt }: Connection = navigator.connection;
  return compact({ downlink, effectiveType, rtt });
};
const storageEstimate = async (): Promise<Value> => {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return compact({ quota, usage });
  } catch {
    return { quota: null, usage: null };
  }
};
interface CategoryTotals {
  foreign: Fields;
  local: Fields;
}
/** Count the visitors, origins and bytes that this origin's storage holds. */
const describeStorage = async (): Promise<Fields> => {
  const owners = { foreign: new Set<string>(), local: new Set<string>() };
  const origins = new Set<string>();
  const byteTotals = { foreign: 0, local: 0 };
  const byteTotalsByCategory: CategoryTotals = { foreign: {}, local: {} };
  const keys = localData.keys();
  const values = keys.map((key) => localData.read(key) ?? "");
  for (const [index, key] of keys.entries()) {
    const category = categoryOf(key);
    if (!category) {
      continue;
    }
    const place = isForeign(key) ? "foreign" : "local";
    const owner = ownerOf(key);
    if (owner) {
      owners[place].add(owner);
    }
    if (place === "foreign") {
      origins.add(key.split("_")[0] ?? "");
    }
    const size = key.length + (values[index]?.length ?? 0);
    const totals = byteTotalsByCategory[place];
    byteTotals[place] += size;
    totals[category] = Number(totals[category] ?? 0) + size;
  }
  return {
    byteTotals,
    byteTotalsByCategory: { ...byteTotalsByCategory },
    foreignOriginCount: origins.size,
    idCounts: { foreign: owners.foreign.size, local: owners.local.size },
    numKeys: keys.length,
    sizeKeys: keys.join(",").length,
    sizeValues: values.join(",").length,
    storageEstimate: await storageEstimate(),
  };
};
const describeSnippet = (address: string) => {
  const { host, pathname, protocol } = new URL(address, document.baseURI);
  return { host, path: pathname, scheme: protocol.slice(0, -1) };
};
/** Describe which features the page uses, once it has loaded. */
const secondReport = async (runtime: Runtime): Promise<Fields> => {
  const { catalog, shared, usage } = runtime;
  usage.call("get.state");
  const activeExperimentIds = createState(runtime).getActiveExperimentIds();
  const { report } = usage;
  const extras = compact({
    ...usage.extras,
    DOMObservationData: usage.observations,
    activeExperimentIds,
    // These two keep counting until the report leaves the page.
    apiCalls: usage.calls,
    beacon: { cjsOnload: true },
    experimental: catalog.experimental ?? {},
    featuresNeeded: usage.features(),
    networkInfo: networkInfo(),
    numPages: Object.keys(catalog.pages).length,
    paintTimings: paintTimings(),
    prototypeJS:
      "Prototype" in window ? globalValue("Prototype.Version") : undefined,
    snippet: report["url"] ? describeSnippet(String(report["url"])) : undefined,
    xdFramesLoaded: shared.isLoaded ? 1 : undefined,
  });
  // oxlint-disable-next-line sort-keys -- The storage part waits for the browser, so it comes last.
  return {
    apis: Object.keys(usage.calls),
    extras,
    id: report["id"],
    navigationTimings: fieldsOf(parseValue(JSON.stringify(performance)))[
      "timing"
    ],
    project: catalog.snippetId || catalog.projectId,
    sampleRate,
    userTimings: {},
    v: reportVersion,
    xd: true,
    lsMetrics: await describeStorage(),
  };
};

/** Start the report that Optimizely uses to watch its own client. */
export const startReport = (
  { signal, usage }: Runtime,
  snippetUrl: string | undefined
) => {
  if (signal.aborted) {
    return;
  }
  Object.assign(usage.report, {
    id: crypto.randomUUID().replaceAll("-", ""),
    sampleRate,
    sync: !document.body,
    timebase: Date.now(),
    ...(snippetUrl ? { url: snippetUrl } : undefined),
  });
  usage.extras["initialDOMState"] = document.readyState;
  requestAnimationFrame(() => {
    usage.report["render"] = Date.now() - Number(usage.report["timebase"]);
  });
};
/** Send one report after the client has started and one after the page loads. */
export const sendReports = (runtime: Runtime) => {
  const { log, signal } = runtime;
  let first: Promise<void> | undefined;
  const attempt = async (create: () => Fields | Promise<Fields>) => {
    try {
      const report = await create();
      await first;
      if (!signal.aborted) {
        await post(runtime, report);
      }
    } catch (error) {
      log.warn("The performance report failed", String(error));
    }
  };
  const sendSecond = () => runtime.track(attempt(() => secondReport(runtime)));
  if (document.readyState === "complete") {
    later(signal, 0, sendSecond);
  } else {
    window.addEventListener("load", sendSecond, { once: true, signal });
  }
  later(signal, 0, () => {
    try {
      const report = firstReport(runtime);
      first = post(runtime, report);
      runtime.track(first);
    } catch (error) {
      // Without a visitor there is nothing to describe yet.
      log.warn("The performance report failed", String(error));
    }
  });
};
/** Values that a page adds to the report with the `rum` command. */
export const addToReport = ({ usage }: Runtime, data: Fields) => {
  const { extras, ...rest } = data;
  Object.assign(usage.report, rest);
  Object.assign(usage.extras, fieldsOf(extras));
};
