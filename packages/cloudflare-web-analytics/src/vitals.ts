import type { Metric } from "@ownside/core/vitals";

interface Measured {
  path: string;
  value: number;
}
interface Shift extends Measured {
  currentRect?: DOMRectReadOnly | undefined;
  element?: string | undefined;
  previousRect?: DOMRectReadOnly | undefined;
}
interface LargestPaint extends Measured {
  element?: string | undefined;
  erd: number;
  fp?: string | null | undefined;
  it?: string | undefined;
  rld: number;
  rlt: number;
  size?: number | undefined;
  url?: string | undefined;
}
interface Interaction extends Measured {
  element?: string | undefined;
  idy: number;
  name?: string | undefined;
  pdn: number;
  pdy: number;
}
export interface CollectedVitals {
  cls?: Shift;
  fcp?: Measured;
  inp?: Interaction;
  lcp?: LargestPaint;
  ttfb?: Measured;
}

/** Keep the latest value of each metric, and the slowest interaction. */
export const vitalsCollector = () => {
  let current: CollectedVitals = {};
  const add = (metric: Metric) => {
    const { name, value } = metric;
    const measured = { path: location.pathname, value };
    if (name === "CLS") {
      const { largestShiftSource, largestShiftTarget } = metric.attribution;
      current.cls = {
        ...measured,
        currentRect: largestShiftSource?.currentRect,
        element: largestShiftTarget,
        previousRect: largestShiftSource?.previousRect,
      };
      return;
    }
    measured.value = Math.ceil(value);
    if (name === "LCP") {
      const { attribution } = metric;
      current.lcp = {
        ...measured,
        element: attribution.target,
        erd: Math.ceil(attribution.elementRenderDelay),
        fp: attribution.lcpEntry?.element?.getAttribute("fetchpriority"),
        it: attribution.lcpResourceEntry?.initiatorType,
        rld: Math.ceil(attribution.resourceLoadDelay),
        rlt: Math.ceil(attribution.resourceLoadDuration),
        size: attribution.lcpEntry?.size,
        url: attribution.url,
      };
    } else if (name === "FCP") {
      current.fcp = measured;
    } else if (name === "TTFB") {
      current.ttfb = measured;
    } else if (!current.inp || current.inp.value < measured.value) {
      const { attribution } = metric;
      current.inp = {
        ...measured,
        element: attribution.interactionTarget,
        idy: Math.ceil(attribution.inputDelay),
        name: attribution.interactionType,
        pdn: Math.ceil(attribution.processingDuration),
        pdy: Math.ceil(attribution.presentationDelay),
      };
    }
  };
  return {
    add,
    get firstPaint() {
      return current.fcp?.value;
    },
    take() {
      const taken = current;
      current = {};
      return taken;
    },
  };
};
