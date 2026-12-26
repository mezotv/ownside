import type { Detail } from "./detail.js";
import type { ConsoleLevel } from "./instrument-console.js";
import type { DomSignal } from "./instrument-dom.js";
import type { ErrorSignal } from "./instrument-errors.js";
import type { FetchEndSignal, FetchSignal } from "./instrument-fetch.js";
import type { XhrSignal } from "./instrument-xhr.js";

export interface Signals {
  console: { args: Detail[]; level: ConsoleLevel };
  dom: DomSignal;
  error: ErrorSignal;
  fetch: FetchSignal;
  "fetch-body-resolved": FetchEndSignal;
  history: { from: string | undefined; to: string };
  unhandledrejection: Detail;
  xhr: XhrSignal;
}
type Handlers = {
  [Name in keyof Signals]: ((signal: Signals[Name]) => void)[];
};

/** Patch each browser API once and share what it reports between integrations. */
export class Topics {
  readonly #handlers: Handlers = {
    console: [],
    dom: [],
    error: [],
    fetch: [],
    "fetch-body-resolved": [],
    history: [],
    unhandledrejection: [],
    xhr: [],
  };
  readonly #installed = new Set<string>();

  /** Run a setup step once per hub. */
  once(name: string, install: () => void) {
    if (!this.#installed.has(name)) {
      this.#installed.add(name);
      install();
    }
  }
  /** Call the handler for each signal, before all others when `early` is set. */
  subscribe<Name extends keyof Signals>(
    name: Name,
    handler: (signal: Signals[Name]) => void,
    early = false
  ) {
    const list = this.#handlers[name];
    if (early) {
      list.unshift(handler);
    } else {
      list.push(handler);
    }
    return () => {
      const index = list.indexOf(handler);
      if (index !== -1) {
        list.splice(index, 1);
      }
    };
  }
  clear() {
    for (const list of Object.values(this.#handlers)) {
      list.length = 0;
    }
  }
  publish<Name extends keyof Signals>(name: Name, signal: Signals[Name]) {
    for (const handler of this.#handlers[name]) {
      try {
        handler(signal);
      } catch {
        // Instrumentation must never break the page's own call.
      }
    }
  }
}
