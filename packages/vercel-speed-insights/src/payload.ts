import type { Metric } from "@ownside/core/vitals";

import type { PageRoute } from "./routes.js";

export interface SpeedInsightsEvent {
  navigationType?: string;
  route?: string | undefined;
  type: "vital";
  url: string;
}
/** Return the event with another URL to edit it, or nothing to drop it. */
export type BeforeSend = (
  event: SpeedInsightsEvent
) => SpeedInsightsEvent | false | null | undefined;

export interface Sample {
  metric: Metric;
  /** The route at the time of the metric. Without it, the route is resolved from the URL when sending. */
  page?: PageRoute;
  url: string;
}

interface NetworkNavigator extends Navigator {
  connection?: { effectiveType?: string };
}
export const connectionSpeed = (nav: NetworkNavigator = navigator) =>
  nav.connection?.effectiveType ?? "";

const eventTarget = (metric: Metric) => {
  if (metric.name === "CLS") {
    return { eventTarget: metric.attribution.largestShiftTarget };
  }
  if (metric.name === "INP") {
    const { interactionTarget, interactionType } = metric.attribution;
    return { eventTarget: interactionTarget, eventType: interactionType };
  }
  if (metric.name === "LCP") {
    return { eventTarget: metric.attribution.target };
  }
};

const rounded = ({ name, value }: Metric) =>
  name === "CLS" ? Math.floor(value * 10_000) / 10_000 : Math.round(value);

/** Show the framework's path instead of a rewritten one. Its query belongs to the old address. */
const withPath = (address: string, path?: string) => {
  const url = new URL(address);
  if (!path || url.pathname === path) {
    return address;
  }
  url.pathname = path;
  url.search = "";
  return url.href;
};

export const describeMetric = (
  { metric, url }: Sample,
  { path, route }: PageRoute
) => ({
  attribution: eventTarget(metric),
  href: withPath(url, path),
  id: metric.id,
  navigationType: metric.navigationType,
  route,
  type: metric.name,
  value: rounded(metric),
});
export type ReportedMetric = ReturnType<typeof describeMetric>;

/** Let the page edit the URL or drop the metric. A failing handler drops it too. */
export const applyBeforeSend = (
  metric: ReportedMetric,
  beforeSend: BeforeSend | undefined
): ReportedMetric | undefined => {
  if (!beforeSend) {
    return metric;
  }
  const { href, navigationType, route } = metric;
  try {
    const event = beforeSend({
      navigationType,
      route,
      type: "vital",
      url: href,
    });
    return event ? { ...metric, href: event.url } : undefined;
  } catch (error) {
    globalThis.reportError?.(error);
  }
};
