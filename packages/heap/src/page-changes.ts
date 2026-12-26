import { later } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { compact, fieldsOf, parseValue, textOf } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { pageAddress, pathOf } from "./page-facts.js";

/** Where a page leaves its path for when the browser restores the next one. */
export const previousKey = "previousPage";
const current = () => location.pathname + location.hash + location.search;
/** Report a page view when the address changes or the browser restores a page. */
export const watchPageChanges = (engine: Engine) => {
  const { signal } = engine;
  let last = current();
  const report = (previous: string | undefined) => {
    const pageviewInfo = compact({
      previous_page: previous,
      url: pageAddress(engine),
    });
    later(signal, 0, () =>
      engine.createPageview({ pageviewInfo, time: Date.now() })
    );
  };
  const check = () => {
    const next = current();
    if (next !== last) {
      engine.flushEvents();
      const previous = pathOf(last);
      last = next;
      report(previous);
    }
  };
  const stop = observeHistory(history, check);
  signal.addEventListener("abort", stop, { once: true });
  const options = { capture: true, signal };
  window.addEventListener("popstate", check, options);
  window.addEventListener("hashchange", check, options);
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted) {
        const stored = parseValue(readStorage("sessionStorage", previousKey));
        report(textOf(stored) || undefined);
      }
    },
    options
  );
  window.addEventListener(
    "pagehide",
    ({ persisted }) => {
      const { path } = fieldsOf(
        fieldsOf(engine.visitor.record.pageviewProperties).url
      );
      if (persisted && path) {
        writeStorage("sessionStorage", previousKey, JSON.stringify(path));
      }
    },
    options
  );
};
