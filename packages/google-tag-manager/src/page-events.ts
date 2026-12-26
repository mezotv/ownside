import { every, exposeGlobal } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";

import { sharedListener } from "./listener.js";
import type { Listener } from "./listener.js";
import type { LayerValue } from "./values.js";

export const listenForErrors = sharedListener(String, ({ push, signal }) => {
  const { onerror: previous } = window;
  const restore = exposeGlobal(
    window,
    "onerror",
    (message, url, line, column, error) => {
      previous?.call(window, message, url, line, column, error);
      // Browsers pass an event instead of a text for elements that fail.
      const text = message instanceof Event ? message.type : message;
      push({
        event: "gtm.pageError",
        "gtm.errorLineNumber": line,
        "gtm.errorMessage": text,
        "gtm.errorUrl": url,
      });
      return false;
    }
  );
  signal.addEventListener("abort", restore, { once: true });
});

const readPage = () => {
  const { hash, host, pathname, protocol } = location;
  // SAFETY: Pages keep plain data in the history state. It is only passed on.
  const state = history.state as LayerValue;
  return {
    fragment: hash.slice(1),
    state,
    url: `${protocol}//${host}${pathname}`,
  };
};
export const listenForHistory = sharedListener(String, ({ push, signal }) => {
  let current = { ...readPage(), url: location.href.replace(/#.*$/su, "") };
  const report = (source: string) => {
    const next = readPage();
    const old = current;
    current = next;
    push({
      event: "gtm.historyChange",
      "gtm.historyChangeSource": source,
      "gtm.newHistoryState": next.state,
      "gtm.newUrl": next.url,
      "gtm.newUrlFragment": next.fragment,
      "gtm.oldHistoryState": old.state,
      "gtm.oldUrl": old.url,
      "gtm.oldUrlFragment": old.fragment,
    });
  };
  const stop = observeHistory(history, (_args, method) => report(method));
  signal.addEventListener("abort", stop, { once: true });
  window.addEventListener("popstate", () => report("popstate"), { signal });
});

let timers = 0;
export const listenForTimer: Listener =
  ({ push, signal }) =>
  (trigger, { eventName, interval, limit }) => {
    const delay = Number(interval);
    const most = Number(limit) || 0;
    if (!(delay > 0)) {
      return;
    }
    const started = Date.now();
    let count = 0;
    const stopped = new AbortController();
    const active = AbortSignal.any([signal, stopped.signal]);
    timers += 1;
    const timer = timers;
    every(active, delay, () => {
      count += 1;
      const now = Date.now();
      push({
        event: eventName || "gtm.timer",
        "gtm.timerCurrentTime": now,
        "gtm.timerElapsedTime": now - started,
        "gtm.timerEventNumber": count,
        "gtm.timerId": timer,
        "gtm.timerInterval": delay,
        "gtm.timerLimit": most,
        "gtm.timerStartTime": started,
        "gtm.triggers": trigger,
      });
      if (most > 0 && count >= most) {
        stopped.abort();
      }
    });
  };
