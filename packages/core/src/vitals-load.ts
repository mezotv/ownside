import { restoredVisit } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import {
  activationStart,
  loadStateAt,
  navigationEntry,
} from "./vitals-entries.js";
import type { TtfbAttribution, Visit } from "./vitals-metrics.js";

export const trackFcp = (
  context: Context,
  enabled: boolean,
  onPaint: () => void
): Tracker => {
  const { schedule, visibility } = context;
  const gauge = context.gauge("FCP", (value, entries, visit) => {
    if (visit.entry) {
      return {
        firstByteToFCP: value,
        loadState: "complete",
        navigationEntry: visit.entry,
        timeToFirstByte: 0,
      };
    }
    const [entry] = entries;
    const navigation = entry && navigationEntry();
    if (!navigation) {
      return {
        firstByteToFCP: value,
        loadState: loadStateAt(visit.navigationStartTime),
        timeToFirstByte: 0,
      };
    }
    const firstByte = Math.max(
      0,
      navigation.responseStart - (navigation.activationStart ?? 0)
    );
    return {
      fcpEntry: entry,
      firstByteToFCP: value - firstByte,
      loadState: loadStateAt(entry.startTime),
      navigationEntry: navigation,
      timeToFirstByte: firstByte,
    };
  });
  const report = () => {
    if (enabled) {
      gauge.report(true);
    }
    onPaint();
  };
  return {
    entry(entry) {
      if (
        entry.entryType === "paint" &&
        entry.name === "first-contentful-paint" &&
        entry.startTime < visibility.firstHidden &&
        gauge.visit.navigationType !== "soft-navigation"
      ) {
        gauge.set(Math.max(entry.startTime - activationStart(), 0), [entry]);
        report();
      }
    },
    navigate(visit) {
      const { entry } = visit;
      const painted = entry?.presentationTime || entry?.paintTime || 0;
      gauge.begin(visit, Math.max(painted - visit.navigationStartTime, 0));
      report();
    },
    restore(time) {
      gauge.begin(restoredVisit(gauge.visit, time));
      schedule.painted(() => {
        gauge.set(performance.now() - time);
        report();
      });
    },
  };
};

export const trackTtfb = (context: Context): Tracker => {
  const { schedule, signal } = context;
  let ready = false;
  // Soft navigations that came before the document itself could be measured.
  const early: Visit[] = [];
  const gauge = context.gauge(
    "TTFB",
    (value, [entry], visit): TtfbAttribution => {
      const phases = {
        cacheDuration: 0,
        connectionDuration: 0,
        dnsDuration: 0,
        requestDuration: 0,
        waitingDuration: 0,
      };
      if (!entry || visit.entry || entry.entryType !== "navigation") {
        return entry ? { ...phases, navigationEntry: entry } : phases;
      }
      const navigation = navigationEntry();
      if (!navigation) {
        return phases;
      }
      const start = navigation.activationStart ?? 0;
      const since = (time: number) => Math.max(time - start, 0);
      const waiting = since(navigation.workerStart || navigation.fetchStart);
      const lookup = since(navigation.domainLookupStart);
      const connect = since(navigation.connectStart);
      const connected = since(navigation.connectEnd);
      return {
        cacheDuration: lookup - waiting,
        connectionDuration: connected - connect,
        dnsDuration: connect - lookup,
        navigationEntry: navigation,
        requestDuration: value - connected,
        waitingDuration: waiting,
      };
    }
  );
  const begin = (visit: Visit) => {
    gauge.begin(visit);
    gauge.set(0, visit.entry && [visit.entry]);
    gauge.report(true);
  };
  const measure = () => {
    const navigation = navigationEntry();
    if (navigation) {
      ready = true;
      gauge.set(Math.max(navigation.responseStart - activationStart(), 0), [
        navigation,
      ]);
      gauge.report(true);
      for (const visit of early.splice(0)) {
        begin(visit);
      }
    }
  };
  // The load event end is not set until the load handlers return.
  if (document.readyState === "complete") {
    schedule.soon(measure);
  } else {
    globalThis.addEventListener("load", () => schedule.soon(measure), {
      capture: true,
      once: true,
      signal,
    });
  }
  return {
    navigate(visit) {
      if (ready) {
        begin(visit);
      } else {
        early.push(visit);
      }
    },
    restore(time) {
      if (ready) {
        gauge.begin(restoredVisit(gauge.visit, time), 0);
        gauge.report(true);
      }
    },
  };
};
