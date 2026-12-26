import { listIn, present } from "./checks.js";
import type { Log } from "./log.js";
import { select, whenPresent } from "./select.js";
import type { Config } from "./settings.js";
import type { OfferItem, OfferMetric } from "./types.js";

type Report = (name: string, type: string, token: string) => Promise<void>;
type Listener = () => void;

/** Listen for the events that the offers of an answer want to count. */
export const createMetrics = (
  settings: () => Config,
  log: Log,
  signal: AbortSignal
) => {
  const views = new Map<string, Map<string, Listener>>();
  /** One view is active at a time, so its listeners replace the previous ones. */
  const replaceViews = (name: string, type: string, elements: Element[]) => {
    if (views.has(name)) {
      return;
    }
    for (const listener of [...views.values()].flatMap((known) => [
      ...known.values(),
    ])) {
      for (const element of elements) {
        element.removeEventListener(type, listener);
      }
    }
    views.clear();
  };
  const follow = async (
    metric: OfferMetric,
    name: string,
    report: Report,
    inView: boolean
  ) => {
    const { eventToken = "", selector, type = "" } = metric;
    if (
      !present(selector) ||
      !(await whenPresent(selector, settings().selectorsPollingTimeout, signal))
    ) {
      log.warn("metric element not found", metric);
      log.trace({ message: "metric element not found", metric });
      return;
    }
    if (signal.aborted) {
      return;
    }
    log.trace({ metric });
    const elements = select(selector);
    if (type === "click") {
      for (const element of elements) {
        element.classList.add("at-element-click-tracking");
      }
    }
    const listener = () => {
      void report(name, type, eventToken);
    };
    if (inView) {
      const key = [type, String(selector), eventToken].join(":");
      if (views.get(name)?.has(key)) {
        return;
      }
      replaceViews(name, type, elements);
      const known = views.get(name) ?? new Map<string, Listener>();
      views.set(name, known.set(key, listener));
    }
    for (const element of elements) {
      element.addEventListener(type, listener, { signal });
    }
  };
  return async (
    { metrics }: Pick<OfferItem, "metrics">,
    name: string,
    report: Report,
    inView = false
  ) => {
    await Promise.all(
      listIn(metrics).map((metric) => follow(metric, name, report, inView))
    );
  };
};
export type FollowMetrics = ReturnType<typeof createMetrics>;
