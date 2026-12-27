import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { observeVitals } from "@ownside/core/vitals";

const longestWait = 20_000;

/** Report the Web Vitals once, after 20 seconds or when the visitor leaves. */
export const reportVitals = (
  signal: AbortSignal,
  report: (values: Fields) => void,
  measure = observeVitals
) => {
  const values: Fields = {
    cls: null,
    fcp: null,
    inp: null,
    lcp: null,
    ttfb: null,
  };
  const vitals = measure(
    ({ name, value }) => {
      values[name.toLowerCase()] = value;
    },
    { reportAllChanges: ["CLS", "INP", "LCP"] }
  );
  const finished = new AbortController();
  const active = AbortSignal.any([signal, finished.signal]);
  const finish = () => {
    vitals.finalize();
    vitals.dispose();
    finished.abort();
    report(values);
  };
  later(active, longestWait, finish);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        finish();
      }
    },
    { signal: active }
  );
  window.addEventListener("pagehide", finish, { signal: active });
  signal.addEventListener("abort", vitals.dispose, { signal: finished.signal });
};
