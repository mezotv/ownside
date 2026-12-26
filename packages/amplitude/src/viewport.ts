import { later } from "@ownside/core/client";
import { observeRoutes } from "@ownside/core/page";

import type { ClientApi } from "./api.js";
import { findAllIn, matchesSelector } from "./dom.js";
import type { ElementData } from "./element-data.js";
import { isPageWanted } from "./element-rules.js";
import type { PageRules } from "./element-rules.js";
import { readable, withoutQuery } from "./environment.js";
import { observePageChanges } from "./page-changes.js";
import { labeled, named, pageViewProperty } from "./properties.js";

interface ViewportOptions {
  client: ClientApi;
  data: ElementData;
  exposureDuration: number;
  /** The pages that may be reported. */
  rules: PageRules;
  selectors: readonly string[];
  signal: AbortSignal;
}
const maximumLength = 18_000;
const repeatDelay = 100;

/** Reports how far the visitor scrolled and which elements were fully visible. */
export const trackViewport = ({
  client,
  data,
  exposureDuration,
  rules,
  selectors,
  signal,
}: ViewportOptions) => {
  const selector = selectors.join(",");
  const exposed = new Set<string>();
  const reported = new Set<string>();
  const seen = new Set<Element>();
  const timers = new Map<Element, () => void>();
  let scrolled = { left: 0, top: 0 };
  let sent: typeof scrolled | undefined;
  let isRecent = false;
  /** The reported page that the collected values belong to. */
  let page: string | undefined;
  /** Whether the current page may be reported. */
  const visit = () => {
    const isWanted = isPageWanted(rules);
    if (isWanted) {
      page = location.href;
    }
    return isWanted;
  };

  const send = (isPageEnd: boolean) => {
    if (isPageEnd && isRecent) {
      return;
    }
    isRecent = true;
    setTimeout(() => {
      isRecent = false;
    }, repeatDelay);
    const { left, top } = scrolled;
    const hasNews = exposed.size > 0 || left !== sent?.left || top !== sent.top;
    if (page !== undefined && hasNews) {
      client.track(named("Viewport Content Updated"), {
        ...labeled({
          "Element Exposed": [...exposed],
          "Max Page X": left + innerWidth,
          "Max Page Y": top + innerHeight,
          "Page URL": readable(withoutQuery(page)),
          "Viewport Height": innerHeight,
          "Viewport Width": innerWidth,
        }),
        ...pageViewProperty(),
      });
      sent = scrolled;
      exposed.clear();
    }
    if (isPageEnd) {
      page = undefined;
      scrolled = { left: 0, top: 0 };
      reported.clear();
      for (const cancel of timers.values()) {
        cancel();
      }
      timers.clear();
      seen.clear();
    }
  };
  const expose = (element: Element) => {
    timers.delete(element);
    if (!visit()) {
      return;
    }
    seen.add(element);
    const path = data.path(element);
    if (!reported.has(path)) {
      reported.add(path);
      exposed.add(path);
      if (JSON.stringify([...exposed]).length >= maximumLength) {
        send(false);
      }
    }
  };

  if (selector) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { intersectionRatio, isIntersecting, target } of entries) {
          if (isIntersecting && !seen.has(target) && isPageWanted(rules)) {
            timers.set(
              target,
              later(signal, exposureDuration, () => expose(target))
            );
          } else if (!isIntersecting && intersectionRatio < 1) {
            timers.get(target)?.();
            timers.delete(target);
          }
        }
      },
      { rootMargin: "0px", threshold: 1 }
    );
    const watch = (root: Element | Document) => {
      for (const element of findAllIn(root, selector)) {
        observer.observe(element);
      }
    };
    watch(document);
    observePageChanges(signal, (records) => {
      for (const node of records.flatMap(({ addedNodes }) => [...addedNodes])) {
        if (node instanceof Element) {
          if (matchesSelector(node, selector)) {
            observer.observe(node);
          }
          watch(node);
        }
      }
    });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  window.addEventListener(
    "scroll",
    () => {
      if (visit()) {
        scrolled = {
          left: Math.max(scrolled.left, Math.floor(scrollX)),
          top: Math.max(scrolled.top, Math.floor(scrollY)),
        };
      }
    },
    { signal }
  );
  visit();
  const end = () => {
    visit();
    send(true);
  };
  window.addEventListener("beforeunload", end, { signal });
  if (window.navigation) {
    window.navigation.addEventListener("navigate", end, { signal });
  } else {
    // The address has already changed here, so the page is the one from before.
    observeRoutes(signal, ["push", "pop"], () => {
      send(true);
      visit();
    });
  }
};
