import type { Fields } from "@ownside/core/values";

import { isSwitchedOn } from "./presence.js";
import type { Config } from "./settings.js";
import type {
  DeliveryRequest,
  DeliveryResponse,
  OfferAction,
  OfferMetric,
  TargetHost,
  TraceList,
} from "./types.js";

/** One step of the library, as Adobe's debugger shows it. */
interface Trace {
  action?: OfferAction;
  dataProvider?: object;
  error?: string;
  message?: string;
  metric?: OfferMetric;
  options?: object;
  request?: DeliveryRequest;
  response?: Fields | DeliveryResponse;
  serverState?: object | undefined;
  source?: string;
  view?: string;
}
type Detail = string | object | null | undefined;

const debugging = () => isSwitchedOn("mboxDebug");

const stamped = (content: Trace | Fields) => ({
  timestamp: Date.now(),
  ...content,
});

/** Write to the console and to the list that Adobe's debugger reads. */
export const createLog = (
  host: TargetHost,
  config: Config,
  signal: AbortSignal
) => {
  const list: TraceList = host.___target_traces ?? [];
  host.___target_traces = list;
  if (debugging()) {
    Object.assign(list, {
      clientTraces: [],
      serverTraces: [],
      settings: config,
      version: "1",
    });
    const add = list.push.bind(list);
    // Other Adobe tools add their traces to the same list.
    list.push = (...traces) => {
      list.serverTraces?.push(...traces.map(stamped));
      return add(...traces);
    };
  }
  signal.addEventListener("abort", () => {
    if (host.___target_traces === list) {
      delete host.___target_traces;
    }
  });
  return {
    debug(...details: Detail[]) {
      if (debugging()) {
        console.debug("AT:", ...details);
      }
    },
    /** Remember a step of this library while debugging. */
    trace(content: Trace) {
      if (debugging()) {
        list.clientTraces?.push(stamped(content));
      }
    },
    /** Keep a trace that the service sent. */
    traceAnswer(content: Fields) {
      list.push(content);
    },
    warn(...details: Detail[]) {
      console.warn("AT:", ...details);
    },
  };
};
export type Log = ReturnType<typeof createLog>;
