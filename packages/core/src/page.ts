import { observeHistory } from "./navigation.js";

const loopback = /^localhost$|^127(?:\.\d+){0,2}\.\d+$|^\[::1?\]$/u;

/** Recognize development pages, which most page analytics tools skip. */
export const isLocalPage = ({
  hostname,
  protocol,
}: Pick<URL, "hostname" | "protocol">) =>
  protocol === "file:" || loopback.test(hostname);

interface AutomationHost extends Window {
  _phantom?: unknown;
  __nightmare?: unknown;
  Cypress?: unknown;
}

/** Recognize common browser automation from the markers it leaves on the page. */
export const isAutomated = (host: AutomationHost = window) =>
  Boolean(
    host._phantom ||
    host.__nightmare ||
    host.navigator.webdriver ||
    host.Cypress
  );

export type RouteChange = "hash" | "pop" | "push" | "replace";

/** Report the selected kinds of client-side navigation after the URL has changed. */
export const observeRoutes = (
  signal: AbortSignal,
  kinds: readonly RouteChange[],
  listener: (kind: RouteChange) => void
) => {
  if (signal.aborted) {
    return;
  }
  if (kinds.includes("push") || kinds.includes("replace")) {
    const stop = observeHistory(history, (_args, method) => {
      const kind = method === "pushState" ? "push" : "replace";
      if (kinds.includes(kind)) {
        listener(kind);
      }
    });
    signal.addEventListener("abort", stop, { once: true });
  }
  if (kinds.includes("pop")) {
    window.addEventListener("popstate", () => listener("pop"), { signal });
  }
  if (kinds.includes("hash")) {
    window.addEventListener("hashchange", () => listener("hash"), { signal });
  }
};

/** Find the link that contains an event target, including links inside SVG artwork. */
export const closestLink = (target: EventTarget | null) => {
  const link = target instanceof Element ? target.closest("a[href]") : null;
  return link instanceof HTMLAnchorElement && link.href ? link : undefined;
};

/** Report primary clicks and middle clicks. Other auxiliary buttons do not open links. */
export const observeClicks = (
  signal: AbortSignal,
  listener: (event: MouseEvent) => void,
  capture = false
) => {
  document.addEventListener("click", listener, { capture, signal });
  document.addEventListener(
    "auxclick",
    (event) => {
      if (event.button === 1) {
        listener(event);
      }
    },
    { capture, signal }
  );
};

/** A middle click, a modifier key or a link target leaves the page open. */
export const opensElsewhere = (event: MouseEvent, link: HTMLAnchorElement) =>
  event.button === 1 ||
  event.ctrlKey ||
  event.metaKey ||
  event.shiftKey ||
  Boolean(link.target && !/^_(?:self|parent|top)$/iu.test(link.target));

/** Compare the text after the last dot with a list of extensions. Remove the query first. */
export const isDownload = (path: string, extensions: readonly string[]) => {
  const extension = path.split(".").at(-1);
  return extension !== undefined && extensions.includes(extension);
};

/** The full scrollable height. Browsers disagree about which element reports it. */
export const documentHeight = () => {
  const { body, documentElement: root } = document;
  return Math.max(
    body?.scrollHeight ?? 0,
    body?.offsetHeight ?? 0,
    body?.clientHeight ?? 0,
    root?.scrollHeight ?? 0,
    root?.offsetHeight ?? 0,
    root?.clientHeight ?? 0
  );
};

/** Run after the document has been parsed. */
export const whenParsed = (signal: AbortSignal, task: () => void) => {
  if (signal.aborted) {
    return;
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", task, {
      once: true,
      signal,
    });
  } else {
    task();
  }
};
