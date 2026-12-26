import { encode } from "./url.js";

type Timing = PerformanceTiming | PerformanceNavigationTiming;
type Span = [name: string, end: number, start: number];

const spansOf = (timing: Timing): Span[] => [
  ["pf_net", timing.connectEnd, timing.fetchStart],
  ["pf_srv", timing.responseStart, timing.requestStart],
  ["pf_tfr", timing.responseEnd, timing.responseStart],
  [
    "pf_dm1",
    timing.domInteractive,
    "domLoading" in timing ? timing.domLoading : timing.responseEnd,
  ],
  ["pf_dm2", timing.domComplete, timing.domInteractive],
  ["pf_onl", timing.loadEventEnd, timing.loadEventStart],
];

const names = ["pf_net", "pf_srv", "pf_tfr", "pf_dm1", "pf_dm2", "pf_onl"];

/** Page speed values. They are part of one request for each page load. */
export class PageTiming {
  #custom = "";
  enabled = true;
  /** The load event has finished, so all values exist. */
  loaded = false;
  sent = false;

  setCustom(values: (string | number | undefined)[]) {
    let result = "";
    for (const [index, value] of values.entries()) {
      if (value !== undefined) {
        if (!/^\d+(?:\.\d+)?$/u.test(String(value))) {
          throw new TypeError(
            `Expected a number for ${names[index]}, received "${value}"`
          );
        }
        result += `&${names[index]}=${encode(Math.round(Number(value)))}`;
      }
    }
    if (!result) {
      throw new TypeError("Expected at least one value");
    }
    this.#custom = result;
    this.sent = false;
    this.loaded = true;
  }

  read() {
    if (this.#custom) {
      this.sent = true;
      return this.#custom;
    }
    // The older API also exists where navigation entries are missing.
    const timing: Timing | undefined =
      performance.timing ?? performance.getEntriesByType("navigation")[0];
    if (!timing) {
      return "";
    }
    const spans = spansOf(timing).filter(([, end, start]) => end && start);
    return spans.some(([, end, start]) => end < start)
      ? ""
      : spans
          .map(([name, end, start]) => `&${name}=${Math.round(end - start)}`)
          .join("");
  }

  /** Values for any request that follows the load event. */
  takeLoaded() {
    if (!this.enabled || !this.loaded || this.sent) {
      return "";
    }
    const values = this.read();
    this.sent = true;
    return values;
  }

  /** Values for a page view that did not get them in another way. */
  takeForView() {
    return this.enabled && !this.sent ? this.read() : "";
  }
}
