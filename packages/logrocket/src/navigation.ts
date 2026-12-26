import { every } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";
import { writeStorage } from "@ownside/core/storage";

import { guarded, isString, isItems, numericOf } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Sink } from "./sink.js";

const storageKey = "__lr_navigation_history_v1";
const mostEntries = 100;
const mostNavigations = 5;
const ratePeriod = 500;
const campaignNames = new Map([
  ["utm_source", "utmSource"],
  ["utm_medium", "utmMedium"],
  ["utm_campaign", "utmCampaign"],
  ["utm_term", "utmTerm"],
  ["utm_content", "utmContent"],
]);

/** Delete the page addresses that this tab remembers. */
export const forgetNavigation = () => {
  writeStorage("sessionStorage", storageKey, null);
};

interface History {
  entries: string[];
  index: number;
}
const readHistory = (): History => {
  const stored = guarded(() => {
    const value: Item = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null"
    );
    return value;
  });
  if (!isItems(stored) || stored.v !== 1 || !Array.isArray(stored.entries)) {
    return { entries: [], index: -1 };
  }
  const entries = stored.entries.filter(isString);
  const index = numericOf(stored.index) ?? -1;
  return {
    entries,
    index: Math.max(-1, Math.min(index, entries.length - 1)),
  };
};
const trim = ({ entries, index }: History): History => {
  const extra = Math.max(0, entries.length - mostEntries);
  return {
    entries: entries.slice(extra),
    index: Math.max(-1, index - extra),
  };
};
const push = ({ entries, index }: History, href: string) => {
  const kept = [...entries.slice(0, index + 1), href];
  return trim({ entries: kept, index: kept.length - 1 });
};
const replace = (history: History, href: string) =>
  history.index >= 0 && history.index < history.entries.length
    ? trim({ ...history, entries: history.entries.with(history.index, href) })
    : push(history, href);
/** Find the entry closest to the current one that has this address. */
const locate = ({ entries, index }: History, href: string) => {
  if (index < 0) {
    return entries.lastIndexOf(href);
  }
  let found = -1;
  for (const [position, entry] of entries.entries()) {
    if (
      entry === href &&
      (found === -1 || Math.abs(position - index) < Math.abs(found - index))
    ) {
      found = position;
    }
  }
  return found;
};
/** The browser does not tell whether a visitor went back or forward. */
const travel = (history: History, href: string) => {
  const index = locate(history, href);
  if (index === -1) {
    return { history: push(history, href), type: "POP_STATE" };
  }
  let type = "POP_STATE";
  if (history.index >= 0 && index !== history.index) {
    type = index < history.index ? "HISTORY_BACK" : "HISTORY_FORWARD";
  }
  return { history: { ...history, index }, type };
};
const loadType = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming ? entry.type : undefined;
};
const readCampaign = (href: string) => {
  const query = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
  const params = new URLSearchParams(query);
  const campaign: Items = {};
  for (const [name, field] of campaignNames) {
    const value = params.getAll(name).at(-1);
    if (value !== undefined) {
      campaign[field] = value;
    }
  }
  return campaign;
};

/** Follow the Navigation API where a sandbox keeps the page's own history object. */
const observeSandbox = (
  signal: AbortSignal,
  onChange: (isPush: boolean) => void
) => {
  const { navigation }: { navigation?: EventTarget } = window;
  let last = location.href;
  if (navigation) {
    navigation.addEventListener(
      "currententrychange",
      (event) => {
        const type = "navigationType" in event ? event.navigationType : null;
        if (location.href !== last && (type === "push" || type === "replace")) {
          onChange(type === "push");
        }
        last = location.href;
      },
      { signal }
    );
    return;
  }
  every(signal, 250, () => {
    if (location.href !== last) {
      last = location.href;
      onChange(true);
    }
  });
  window.addEventListener(
    "popstate",
    () => {
      last = location.href;
    },
    { signal }
  );
};

interface NavigationOptions {
  isSandboxed: boolean;
  /** Runs work once in a session, across its pages. */
  oncePerSession: (key: string, work: () => void) => void;
  signal: AbortSignal;
  sink: Sink;
}
/** Record page loads and changes of the address, with the way they came about. */
export const observeNavigation = ({
  isSandboxed,
  oncePerSession,
  signal,
  sink,
}: NavigationOptions) => {
  let history = readHistory();
  let count = 0;
  let hasWarned = false;
  const readHref = () => sink.sanitizeUrl(location.href);
  const originOf = () => history.entries[history.index];
  const save = (next: History) => {
    history = next;
    guarded(() =>
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ entries: next.entries, index: next.index, v: 1 })
      )
    );
  };
  const report = (
    type: string,
    href: string,
    originHref: string | undefined
  ) => {
    count += 1;
    if (count > mostNavigations) {
      if (!hasWarned) {
        hasWarned = true;
        sink.log(
          "warn",
          "LogRocket: the page navigates too often. Some of the changes are not recorded."
        );
      }
      return;
    }
    const isLoad = type === "PAGE_LOAD" || type === "PAGE_REFRESH";
    const perfNow = isLoad ? Math.round(performance.now()) : undefined;
    const campaign = isLoad ? readCampaign(href) : {};
    if (Object.keys(campaign).length > 0) {
      oncePerSession("hasSentUTMParams", () =>
        sink.add("browser.UTMParamsEvent", () => ({ ...campaign, href }))
      );
    }
    sink.add("browser.NavigationEvent", () => ({
      href,
      navigationType: type,
      ...(originHref !== undefined && { originHref }),
      ...(perfNow !== undefined && { perfNow }),
    }));
  };

  const start = () => {
    const href = readHref();
    const origin = originOf();
    const kind = loadType();
    if (kind === "reload") {
      save(replace(history, href));
      report("PAGE_REFRESH", href, origin);
    } else if (kind === "back_forward") {
      const next = travel(history, href);
      save(next.history);
      report(next.type, href, origin);
    } else {
      save(push(history, href));
      report("PAGE_LOAD", href, origin);
    }
  };
  start();
  const change = (isPush: boolean) => {
    const href = readHref();
    const origin = originOf();
    save(isPush ? push(history, href) : replace(history, href));
    report(isPush ? "PUSH_STATE" : "REPLACE_STATE", href, origin);
  };
  window.addEventListener(
    "popstate",
    () => {
      const href = readHref();
      const origin = originOf();
      const next = travel(history, href);
      save(next.history);
      if (href !== origin) {
        report(next.type, href, origin);
      }
    },
    { signal }
  );
  if (isSandboxed) {
    observeSandbox(signal, change);
  } else {
    signal.addEventListener(
      "abort",
      observeHistory(window.history, (args, method) => {
        if (args[2]) {
          change(method === "pushState");
        }
      }),
      { once: true }
    );
  }
  every(signal, ratePeriod, () => {
    count = 0;
  });
};
