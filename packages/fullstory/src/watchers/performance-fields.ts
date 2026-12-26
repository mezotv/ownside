const request = `redirectStart redirectEnd fetchStart domainLookupStart domainLookupEnd connectStart
  connectEnd secureConnectionStart requestStart responseStart responseEnd`;
const sizes = "decodedBodySize encodedBodySize transferSize";
const span = "name startTime duration";

const fields = (names: string) => names.split(/\s+/u);

export interface EntryFormat {
  fields: string[];
  /** The number that the recording uses for this type of entry. */
  type: number;
}

const format = (type: number, names: string): EntryFormat => ({
  fields: fields(names),
  type,
});

/** What is recorded of each type of performance entry, in this order. */
export const entryFormats = new Map([
  [
    "navigation",
    format(
      1,
      `${span} initiatorType ${request} unloadEventStart unloadEventEnd domInteractive
      domContentLoadedEventStart domContentLoadedEventEnd domComplete loadEventStart loadEventEnd
      type redirectCount ${sizes} activationStart`
    ),
  ],
  ["resource", format(2, `${span} initiatorType ${request} ${sizes}`)],
  ["paint", format(3, span)],
  ["mark", format(4, span)],
  ["measure", format(5, span)],
  ["layout-shift", format(8, "startTime value hadRecentInput")],
  ["first-input", format(9, `${span} processingStart`)],
  [
    "largest-contentful-paint",
    format(10, `${span} renderTime loadTime size element`),
  ],
  ["longtask", format(11, span)],
  [
    "event",
    format(12, `${span} processingStart processingEnd interactionId target`),
  ],
  [
    "long-animation-frame",
    format(
      14,
      `${span} renderStart styleAndLayoutStart blockingDuration firstUIEventTimestamp`
    ),
  ],
]);

export const timingFormat = format(
  0,
  `navigationStart unloadEventStart unloadEventEnd redirectStart redirectEnd fetchStart
  domainLookupStart domainLookupEnd connectStart connectEnd secureConnectionStart requestStart
  responseStart responseEnd domLoading domInteractive domContentLoadedEventStart
  domContentLoadedEventEnd domComplete loadEventStart loadEventEnd`
);
export const memoryFormat = format(
  6,
  "jsHeapSizeLimit totalJSHeapSize usedJSHeapSize"
);
export const scriptFormat = format(
  15,
  `${span} invokerType invoker executionStart sourceURL sourceFunctionName sourceCharPosition
  pauseDuration forcedStyleAndLayoutDuration windowAttribution`
);
export const originType = 7;
export const interactionsType = 13;
