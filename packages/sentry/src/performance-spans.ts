import type { Client } from "./client.js";
import { isFinite } from "./detail.js";
import type { Attributes } from "./events.js";
import { addMeasurement } from "./measurement.js";
import { names } from "./names.js";
import {
  absoluteTime,
  resourceAttributes,
  supportsEntries,
  watchEntries,
} from "./performance-entries.js";
import type { Span } from "./quiet-span.js";
import type { SpanOptions } from "./tracer.js";
import { filterUrl, splitUrl } from "./urls.js";

const metricsOrigin = "auto.ui.browser.metrics";
const resourceOrigin = "auto.resource.browser.metrics";

/** Add a finished child. The parent starts earlier if the child did. */
export const addChild = (
  client: Client,
  parent: Span,
  start: number,
  end: number,
  options: Omit<SpanOptions, "parentSpan" | "startTime">
) => {
  const begun = parent.getStaticSpanJSON().start_timestamp;
  if (begun && begun > start) {
    parent.updateStartTime(start);
  }
  client.hub.tracer
    .startInactive({ ...options, parentSpan: parent, startTime: start })
    .end(end);
};

/** Work from before a navigation belongs to the page before it. */
const isEarlier = (parent: Span, start: number) => {
  const { attributes, start_timestamp } = parent.getSpanJSON();
  return (
    attributes[names.op] === "navigation" &&
    Boolean(start_timestamp) &&
    start < start_timestamp
  );
};

interface FrameScript extends PerformanceEntry {
  invoker?: string;
  invokerType?: string;
  sourceURL?: string;
  sourceFunctionName?: string;
  sourceCharPosition?: number;
}
interface FrameEntry extends PerformanceEntry {
  scripts?: readonly FrameScript[];
}
const blockedName = "Main UI thread blocked";

const describeScript = (script: FrameScript): Attributes => ({
  "browser.script.invoker": script.invoker,
  "browser.script.invoker_type": script.invokerType,
  "browser.script.source_char_position":
    script.sourceCharPosition === -1 ? undefined : script.sourceCharPosition,
  "code.file.path": script.sourceURL || undefined,
  "code.function.name": script.sourceFunctionName || undefined,
  [names.origin]: metricsOrigin,
});

/** Record when the page could not respond to the visitor. */
export const trackBlocking = (
  client: Client,
  longFrames: boolean,
  longTasks: boolean
) => {
  const { hub } = client;
  const frames = longFrames && supportsEntries("long-animation-frame");
  if (!frames && !longTasks) {
    return;
  }
  watchEntries(hub, frames ? "long-animation-frame" : "longtask", (entries) => {
    const parent = hub.scope.span;
    if (!parent) {
      return;
    }
    for (const entry of entries) {
      const { scripts }: FrameEntry = entry;
      const start = absoluteTime(entry.startTime);
      const [script] = scripts ?? [];
      if ((script || !frames) && !isEarlier(parent, start)) {
        addChild(client, parent, start, start + entry.duration / 1000, {
          attributes: script
            ? describeScript(script)
            : { [names.origin]: metricsOrigin },
          name: blockedName,
          op: frames ? "ui.long_animation_frame" : "ui.long_task",
        });
      }
    }
  });
};

interface Phase {
  op: string;
  name: string;
  start: keyof PerformanceNavigationTiming;
  end: keyof PerformanceNavigationTiming;
}
const phases: Phase[] = [
  {
    end: "unloadEventEnd",
    name: "Unload event",
    op: "browser.unload_event",
    start: "unloadEventStart",
  },
  {
    end: "redirectEnd",
    name: "Redirect",
    op: "browser.redirect",
    start: "redirectStart",
  },
  {
    end: "domContentLoadedEventEnd",
    name: "DOMContentLoaded event",
    op: "browser.dom_content_loaded_event",
    start: "domContentLoadedEventStart",
  },
  {
    end: "loadEventEnd",
    name: "Load event",
    op: "browser.load_event",
    start: "loadEventStart",
  },
  {
    end: "connectEnd",
    name: "Connect",
    op: "browser.connect",
    start: "connectStart",
  },
  {
    end: "connectEnd",
    name: "TLS handshake",
    op: "browser.tls_ssl",
    start: "secureConnectionStart",
  },
  {
    end: "domainLookupStart",
    name: "Cache lookup",
    op: "browser.cache",
    start: "fetchStart",
  },
  {
    end: "domainLookupEnd",
    name: "DNS lookup",
    op: "browser.dns",
    start: "domainLookupStart",
  },
];
const responsePhases: Phase[] = [
  {
    end: "responseEnd",
    name: "Request",
    op: "browser.request",
    start: "requestStart",
  },
  {
    end: "responseEnd",
    name: "Response",
    op: "browser.response",
    start: "responseStart",
  },
];

interface ResourceEntry extends PerformanceResourceTiming {
  readonly deliveryType?: string;
  readonly renderBlockingStatus?: string;
}
interface NetworkNavigator extends Navigator {
  readonly connection?: {
    effectiveType?: string;
    rtt?: number;
    type?: string;
  };
  readonly deviceMemory?: number;
}

const largestSize = 2_147_483_647;
const sizeOf = (value: number | undefined) =>
  value === undefined || value >= largestSize ? undefined : value;

/** Turn the browser's performance entries into child spans of a route span. */
export class PagePerformance {
  readonly #client: Client;
  readonly #ignored: string[];
  #cursor = 0;
  constructor(client: Client, ignored: string[] = []) {
    this.#client = client;
    this.#ignored = ignored;
  }
  addTo(span: Span) {
    const entries = performance.getEntries();
    for (const entry of entries.slice(this.#cursor)) {
      const start = absoluteTime(entry.startTime);
      if (!isEarlier(span, start)) {
        if (entry instanceof PerformanceNavigationTiming) {
          this.#addNavigation(span, entry);
        } else if (entry instanceof PerformanceResourceTiming) {
          this.#addResource(span, entry);
        } else if (entry.entryType === "paint") {
          addChild(this.#client, span, start, start + entry.duration / 1000, {
            attributes: {
              "browser.paint.type": entry.name,
              [names.op]: "browser.paint",
              [names.origin]: resourceOrigin,
            },
            name: entry.name,
          });
        }
      }
    }
    this.#cursor = Math.max(entries.length - 1, 0);
    this.#describeDevice(span);
  }
  #filter(url: string) {
    return filterUrl(
      url,
      this.#client.getDataCollectionOptions().urlQueryParams
    );
  }
  #addNavigation(span: Span, entry: PerformanceNavigationTiming) {
    const listed = entry.responseEnd ? [...phases, ...responsePhases] : phases;
    for (const { end, name, op, start } of listed) {
      const [from, to] = [Number(entry[start]), Number(entry[end])];
      if ((from && to) || responsePhases.some((phase) => phase.op === op)) {
        const attributes: Attributes = {
          [names.op]: op,
          [names.origin]: metricsOrigin,
          [names.url]: this.#filter(entry.name),
        };
        if (op === "browser.redirect") {
          attributes["http.redirect_count"] = entry.redirectCount;
        }
        addChild(this.#client, span, absoluteTime(from), absoluteTime(to), {
          attributes,
          name: this.#client.streaming ? name : entry.name,
        });
      }
    }
  }
  #addResource(span: Span, entry: ResourceEntry) {
    const { initiatorType: initiator, name } = entry;
    const op = `resource.${initiator || "other"}`;
    if (
      ["fetch", "xmlhttprequest"].includes(initiator) ||
      this.#ignored.includes(op)
    ) {
      return;
    }
    const { host, protocol } = splitUrl(name);
    const address = host?.replace(/^.*@/u, "") || undefined;
    const domain = address?.replace(/:\d+$/u, "") || undefined;
    const start = absoluteTime(entry.startTime);
    addChild(this.#client, span, start, start + entry.duration / 1000, {
      attributes: {
        "http.request.same_origin": name.includes(location.origin),
        "http.response.body.decoded_size": sizeOf(entry.decodedBodySize),
        "http.response.size": sizeOf(entry.transferSize),
        "http.response_delivery_type": entry.deliveryType,
        "resource.render_blocking_status": entry.renderBlockingStatus,
        [names.domain]: domain,
        [names.origin]: resourceOrigin,
        [names.responseSize]: sizeOf(entry.encodedBodySize),
        [names.serverAddress]: address,
        [names.status]: sizeOf(entry.responseStatus),
        [names.url]: this.#filter(name),
        "url.scheme": protocol,
        ...resourceAttributes(entry),
      },
      name: this.#client.streaming
        ? (domain ?? "Resource")
        : name.replace(location.origin, ""),
      op,
    });
  }
  #describeDevice(span: Span) {
    const { connection, deviceMemory, hardwareConcurrency }: NetworkNavigator =
      navigator;
    const { effectiveType, rtt, type } = connection ?? {};
    if (this.#client.streaming) {
      span.setAttributes({
        "device.memory.estimated_capacity": deviceMemory,
        "device.processor_count": hardwareConcurrency,
        "network.connection.effective_type": effectiveType || undefined,
        "network.connection.rtt": rtt,
        "network.connection.type": type || undefined,
      });
      return;
    }
    span.setAttributes({
      connectionType: type || undefined,
      deviceMemory: isFinite(deviceMemory) ? `${deviceMemory} GB` : undefined,
      effectiveConnectionType: effectiveType || undefined,
      hardwareConcurrency: String(hardwareConcurrency),
    });
    const isPageload = span.getSpanJSON().attributes[names.op] === "pageload";
    if (rtt !== undefined && isPageload) {
      addMeasurement(span, "connection.rtt", rtt, "millisecond");
    }
  }
}
