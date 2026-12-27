import { randomId } from "@ownside/core/crypto";
import type { Fields } from "@ownside/core/values";
import type { BasicMetric, observeBasicVitals } from "@ownside/core/vitals";

const frameWindow = 2000;
/** These describe a period, so every page of a single page app has its own value. */
const perRoute = new Set(["CLS", "FPS", "INP"]);

const measureFrames = (
  signal: AbortSignal,
  report: (framesPerSecond: number) => void
) => {
  let frames = 0;
  const startedAt = performance.now();
  const count = () => {
    if (signal.aborted) {
      return;
    }
    frames += 1;
    if (performance.now() - startedAt < frameWindow) {
      requestAnimationFrame(count);
    } else {
      report(Math.round((frames / frameWindow) * 1000));
    }
  };
  if (document.readyState === "complete") {
    requestAnimationFrame(count);
  } else {
    window.addEventListener("load", () => requestAnimationFrame(count), {
      once: true,
      signal,
    });
  }
};

/** Report web vitals and the frame rate, each once for a page or route. */
export const trackVitals = (
  signal: AbortSignal,
  send: (vital: Fields, address?: string) => void,
  maskedPath: (address?: string) => string,
  onRoute: (listener: () => void) => void,
  observe: typeof observeBasicVitals
) => {
  const hasSoftNavigations =
    PerformanceObserver.supportedEntryTypes?.includes("soft-navigation") ??
    false;
  const landing = location.href;
  const reported = new Set<string>();
  let route = 0;
  let frames = new AbortController();

  const report = (
    name: string,
    value: number,
    key: string,
    address?: string
  ) => {
    if (reported.has(key)) {
      return;
    }
    reported.add(key);
    send(
      {
        eventId: randomId(),
        metricName: name,
        metricValue: name === "CLS" ? value : Math.round(value),
        path: maskedPath(address),
        timestamp: Date.now(),
      },
      address
    );
  };
  const reportMetric = (metric: BasicMetric) => {
    const { name, navigationId, navigationType, navigationURL, value } = metric;
    if (hasSoftNavigations) {
      const address =
        navigationType === "soft-navigation" ? navigationURL : landing;
      report(name, value, `${navigationId}:${name}`, address);
    } else {
      report(name, value, perRoute.has(name) ? `route-${route}:${name}` : name);
    }
  };
  const startFrames = () => {
    frames.abort();
    frames = new AbortController();
    const key = `route-${route}:FPS`;
    measureFrames(AbortSignal.any([signal, frames.signal]), (value) =>
      report("FPS", value, key)
    );
  };
  const client = observe(reportMetric, { softNavigations: true });
  signal.addEventListener("abort", client.dispose, { once: true });
  startFrames();
  onRoute(() => {
    route += 1;
    startFrames();
  });
};
