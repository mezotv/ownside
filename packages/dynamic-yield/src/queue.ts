import { later } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { isFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Commands, Handlers, PageChange } from "./commands.js";
import type { ContextStore } from "./context.js";
import {
  hideEmail,
  messagingChoice,
  prepareProperties,
} from "./event-properties.js";
import type { Findify } from "./findify.js";
import { random } from "./hashes.js";
import type { Hub } from "./hub.js";
import type { Placements } from "./placements.js";
import type { Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";
import type { VisitorData } from "./visitor-data.js";

const errorDelay = 150;
const longestStack = 10;
interface Parts {
  context: ContextStore;
  /** The channel itself. The runtime's own publishes through the queue. */
  hub: Hub;
  findify: Findify;
  /** Names the sender of requests that allow or stop messages. */
  optInKey?: string | undefined;
  placements: Placements;
  reports: Reports;
  /** Report a page view and let the site's server renew its cookie. */
  sendPage: (address?: string, count?: boolean) => void;
  visitorData: VisitorData;
}

/** Send errors to Dynamic Yield, each message once. */
const createErrorReports = (runtime: Runtime) => {
  const { consent, hosts, section, signal, visitor } = runtime;
  const known = new Set<string>();
  let waiting: { message: string; name: string; stack: string }[] = [];
  let cancel: (() => void) | undefined;
  const send = () => {
    for (const { message, name, stack } of waiting.splice(0).toReversed()) {
      consent.whenAllowed(() => {
        void request({
          body: JSON.stringify([
            {
              message: `DYID:${visitor()},Message: ${message}`,
              name,
              section,
              stack,
            },
          ]),
          signal,
          url: `https://${hosts.px}/clog`,
        });
      });
    }
  };
  return ({ error, name, sampleRate = 1 }: Commands["internal_error"]) => {
    if (Math.floor(random() * sampleRate) !== 0 || !name) {
      return;
    }
    const message = error?.message ?? name;
    if (known.has(message)) {
      return;
    }
    known.add(message);
    const stack = (error?.stack ?? "").split("\n");
    waiting = [
      ...waiting,
      { message, name, stack: stack.slice(0, longestStack).join("\n") },
    ];
    cancel?.();
    cancel = later(signal, errorDelay, send);
  };
};

/** What each `DY.API` command does. */
export const createHandlers = (
  runtime: Runtime,
  {
    context,
    findify,
    hub,
    optInKey,
    placements,
    reports,
    sendPage,
    visitorData,
  }: Parts
): Handlers => {
  const { consent, counters, enabled, hooks, hosts, signal, state } = runtime;
  const reportError = createErrorReports(runtime);
  const fail = ({ error, name }: Commands["internal_error"]) =>
    hooks.onError?.(name, error?.message ?? "");
  const event = ({ name, properties }: Commands["event"]) => {
    const prepared = prepareProperties(properties);
    const choice = messagingChoice(prepared);
    if (!choice) {
      reports.reportEvent(name, hideEmail(prepared));
      return;
    }
    if (optInKey) {
      void visitorData.sendChoice(choice, optInKey);
    } else {
      hooks.onError?.("messaging choice", "The optInKey option is missing.");
    }
    reports.identify(choice.id, choice.idType);
    reports.reportEvent(name, choice.properties);
  };
  const collect = (feature: string, report: Value) => {
    if (enabled(feature) && hosts.stats && !signal.aborted) {
      tryBeacon(`https://${hosts.stats}/report`, JSON.stringify(report));
    }
  };
  const startPage = (change: PageChange) => {
    hub.publish("spa_start");
    Reflect.deleteProperty(state, "spaReady");
    reports.setAddress(change.url);
    if (change.context) {
      context.set({ ...change.context });
    }
    if (change.countAsPageview !== false) {
      hub.once("spa-ready", () => {
        sendPage(undefined, true);
        counters.countView();
      });
    }
  };
  const endPage = (change: PageChange) => {
    if (state.spaReady || change.executeBeforeConditionsAreReady) {
      runtime.hub.publish("dy-pageview");
    } else {
      hub.once("spa-ready", () => runtime.hub.publish("dy-pageview"));
    }
  };

  return {
    "call-cookie-mirror": visitorData.mirrorCookie,
    callback: (task) => {
      later(signal, 0, task);
    },
    context: (value) => context.set({ ...value }),
    event,
    /** Dynamic Yield takes the properties as text and reports nothing. */
    experiment: ({ name, properties }) =>
      reports.reportEvent(`experiment-${name}`, JSON.stringify(properties)),
    identify: ({ type, uid }) => reports.identify(uid, type),
    internal_error: fail,
    internal_error_with_sample_rate: reportError,
    performance_report: (report) => collect("COLLECT_PERFORMANCE", report),
    pub: ({ args = [], on }) => hub.publish(on, ...args),
    report: reports.reportGiven,
    "report-error": fail,
    reportFindify: ({ name, props }) => findify.convertAndReport(name, props),
    report_metric: reports.metric,
    smartTag: ({ callback: afterRender, inline, name, selector }) =>
      placements.smartTag(name, selector, inline, afterRender),
    spa(change) {
      startPage(change);
      endPage(change);
    },
    spa_end: endPage,
    spa_start: startPage,
    stats_report: (report) => collect("COLLECT_STATS_REPORT", report),
    sub: ({ callback: listener, on }) => {
      if (listener) {
        hub.on(on, listener);
      }
    },
    sub_once: ({ callback: listener, on }) => {
      if (listener) {
        hub.once(on, listener);
      }
    },
    track_event({ action, category, label, properties, value }) {
      const { label: name, value: amount } = isFields(properties)
        ? properties
        : { label, value };
      reports.trackEvent(category, action, name, amount);
    },
    track_pageview({ url }) {
      reports.setAddress(url);
      sendPage(url, true);
      runtime.hub.publish("dy-pageview");
    },
    unsub: ({ callback: listener, on }) => hub.off(on, listener),
    with_consent: (task) => consent.whenAllowed(task),
  };
};
