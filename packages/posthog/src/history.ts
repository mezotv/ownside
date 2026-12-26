import type { Feature, Host } from "./host.js";
import type { PageviewOptions } from "./options.js";
import { parseUrl } from "./urls.js";

type Place = Pick<Location, "hash" | "pathname" | "search">;
const readPlace = (): Place => ({
  hash: location.hash,
  pathname: location.pathname,
  search: location.search,
});

type Method = "pushState" | "replaceState";
interface Hooks {
  after: (method: Method) => void;
  before: () => void;
}
const changesAddress = (url: string | URL | null | undefined) =>
  Boolean(url) && parseUrl(String(url))?.href !== location.href;

/** Watch one history method. The returned function puts the original back. */
const wrapHistory = (method: Method, { after, before }: Hooks) => {
  const original = history[method];
  let active = true;
  const wrapped = (...args: Parameters<History["pushState"]>) => {
    if (active && changesAddress(args[2])) {
      before();
    }
    original.apply(history, args);
    if (active) {
      after(method);
    }
  };
  history[method] = wrapped;
  return () => {
    active = false;
    if (history[method] === wrapped) {
      history[method] = original;
    }
  };
};

const nothing = () => {
  // Only the new address matters here.
};
/** Report every address change of a single-page app. */
export const watchAddress = (listener: () => void) => {
  const controller = new AbortController();
  const { signal } = controller;
  const restores = (["pushState", "replaceState"] as const).map((method) =>
    wrapHistory(method, { after: listener, before: nothing })
  );
  window.addEventListener("popstate", listener, { signal });
  window.addEventListener("hashchange", listener, { signal });
  return () => {
    controller.abort();
    for (const restore of restores) {
      restore();
    }
  };
};

/** Capture a page view when a single-page app changes its address. */
export class HistoryViews implements Feature {
  readonly #host: Host;
  #place: Place = readPlace();
  #stop: (() => void) | undefined;
  /** A view that waits, so that the app can set the page's title first. */
  #pending: (() => void) | undefined;

  constructor(host: Host) {
    this.#host = host;
  }
  get #watched(): PageviewOptions {
    const { capture_pageview: views, disable_capture_url_hashes: noHashes } =
      this.#host.config;
    if (views === "history_change") {
      return { path: true };
    }
    if (views === true || views === false) {
      return {};
    }
    return { ...views, hash: Boolean(views.hash) && !noHashes };
  }
  get #enabled() {
    return Object.values(this.#watched).some(Boolean);
  }

  start() {
    if (!this.#enabled || this.#stop) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const hooks: Hooks = {
      after: (method) => this.#notice(method, true),
      before: () => this.#flush(),
    };
    const restores = [
      wrapHistory("pushState", hooks),
      wrapHistory("replaceState", hooks),
    ];
    window.addEventListener("popstate", () => this.#notice("popstate"), {
      signal,
    });
    if (this.#watched.hash) {
      window.addEventListener("hashchange", () => this.#notice("hashchange"), {
        signal,
      });
    }
    this.#stop = () => {
      controller.abort();
      for (const restore of restores) {
        restore();
      }
    };
  }
  onOptions() {
    this.dispose();
    this.#place = readPlace();
    this.start();
  }
  dispose() {
    this.#stop?.();
    this.#stop = undefined;
    this.#pending = undefined;
  }

  #flush() {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.();
  }
  #notice(type: string, wait = false) {
    this.#flush();
    const place = readPlace();
    const previous = this.#place;
    const watched = this.#watched;
    this.#place = place;
    if (
      (watched.path && place.pathname !== previous.pathname) ||
      (watched.search && place.search !== previous.search) ||
      (watched.hash && place.hash !== previous.hash)
    ) {
      const report = () =>
        this.#host.capture("$pageview", { navigation_type: type });
      if (wait) {
        this.#pending = report;
        queueMicrotask(() => this.#flush());
      } else {
        report();
      }
    }
  }
}
