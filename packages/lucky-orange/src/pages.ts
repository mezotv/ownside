import { later } from "@ownside/core/client";
import { observeRoutes } from "@ownside/core/page";
import type { RouteChange } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "./context.js";
import { pageTitle } from "./describe.js";
import { createId, randomPart, textHash } from "./ids.js";
import type { Session } from "./session.js";
import { names, readJson, writeJson } from "./store.js";
import { pageSize, scrollOffset, urlParts, viewportSize } from "./viewport.js";

const longestPath = 4096;
const longestTurn = 10_000;
const changeNames: Record<RouteChange, string> = {
  hash: "hashchange",
  pop: "popstate",
  push: "pushState",
  replace: "replaceState",
};

const navigationType = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming ? entry.type : undefined;
};
const combine = (changes: readonly string[]) => {
  const winner = ["pushState", "pageshow"].find((name) =>
    changes.includes(name)
  );
  if (winner) {
    return winner;
  }
  return changes.includes("popstate") && changes.includes("hashchange")
    ? "unknown"
    : changes.at(-1);
};
const returnMethod = (change: string) => {
  if (change === "popstate" || change === "pageshow") {
    return "browser-history";
  }
  if (change === "pushState" || change === "hashchange") {
    return "on-page-navigation";
  }
  return change !== "unknown" && navigationType() === "back_forward"
    ? "browser-history"
    : "unknown";
};
const readHistory = () => listOf(readJson("sessionStorage", names.history));
const addressOf = (page: Fields) => fieldsOf(page.url).href;

const getTabId = () => {
  const known = readStorage("sessionStorage", names.tab);
  if (known) {
    return textOf(readJson("sessionStorage", names.tab)) ?? known;
  }
  const created = randomPart().slice(8);
  writeJson("sessionStorage", names.tab, created);
  return created;
};
const getPathHash = () => textHash(location.pathname);
/** A page in a new tab starts with a copy of the opener's session storage. */
const startTab = () => {
  const type = navigationType();
  if (
    window.opener &&
    history.length === 1 &&
    type !== "reload" &&
    type !== "back_forward"
  ) {
    writeJson("sessionStorage", names.tab, randomPart().slice(8));
    writeStorage("sessionStorage", names.history, null);
  }
};

export interface PageHooks {
  onCreate: (id: string, meta: Fields) => void;
  onTurn: (meta: Fields) => void;
}

/** Page views, including the ones of client-side navigation. */
export const createPages = (
  { bus, settings, signal }: Context,
  session: Session,
  { onCreate, onTurn }: PageHooks
) => {
  let pageId: string | null = null;
  let changes: string[] = [];
  let cancelPending: (() => void) | undefined;

  /** Notice a visitor who returns to a page at once. */
  const watchTurns = (view: Fields) => {
    const known = readHistory().filter(isFields);
    const visited = known.filter(
      ({ sessionId }) => sessionId === view.sessionId
    );
    const [origin, stop] = visited.slice(-2);
    const last = visited.at(-1);
    if (!last || addressOf(last) !== addressOf(view)) {
      visited.push(view);
    }
    writeJson("sessionStorage", names.history, [
      ...known.filter(({ sessionId }) => sessionId !== view.sessionId),
      ...visited.slice(-2),
    ]);
    if (!origin || !stop) {
      return;
    }
    const dwell = Number(view.viewedAt) - Number(stop.viewedAt);
    if (
      origin.tabId === view.tabId &&
      stop.tabId === view.tabId &&
      addressOf(origin) === addressOf(view) &&
      addressOf(stop) !== addressOf(view) &&
      dwell >= 0 &&
      dwell <= longestTurn
    ) {
      onTurn({
        destinationDwellTimeMs: dwell,
        destinationPageId: stop.pageId,
        destinationPageUrl: addressOf(stop),
        originPageId: origin.pageId,
        originPageUrl: addressOf(origin),
        returnMethod: returnMethod(textOf(view.changeType) ?? "new"),
        tabId: view.tabId,
      });
    }
  };
  const create = (changeType = "new") => {
    if (signal.aborted) {
      return;
    }
    const hash = String(getPathHash());
    const visited = textOf(session.get("pagePath")) ?? "";
    const path = visited ? `${visited}-${hash}` : hash;
    const order = (numberOf(session.get("pageOrder")) ?? 0) + 1;
    session.set("pagePath", path);
    session.set("pageOrder", order);
    const now = settings.getCurrentServerTime();
    const id = createId(settings.getSiteId(), now);
    const url = urlParts();
    const meta: Fields = {
      changeType,
      order,
      path: path.length < longestPath ? path : undefined,
      previousPageId: textOf(session.get("pageId")),
      screen: {
        browser: pageSize(),
        scroll: scrollOffset(),
        viewport: viewportSize(),
      },
      tabId: getTabId(),
      title: pageTitle(settings.has("site.privacy.scramble")),
      unique: !visited.includes(hash),
      url,
    };
    pageId = id;
    session.set("pageId", id);
    session.set("url", url.href);
    onCreate(id, meta);
    watchTurns({
      changeType,
      pageId: id,
      sessionId: session.getSessionId(),
      tabId: meta.tabId,
      url,
      viewedAt: now,
    });
    bus.emit("Page Viewed", meta);
  };
  const schedule = (change: string) => {
    if (!changes.includes(change)) {
      changes.push(change);
    }
    cancelPending?.();
    // One navigation can cause several events, which count as one page.
    cancelPending = later(signal, 0, () => {
      const changeType = combine(changes);
      changes = [];
      create(changeType);
    });
  };

  return {
    create,
    getPageId: () => pageId,
    getPathHash,
    getTabId,
    getUrlHash: () => textHash(location.href),
    getUrlHref: () => location.href,
    start() {
      startTab();
      create();
      bus.on("Session Created", () => create());
      observeRoutes(signal, ["hash", "pop", "push"], (kind) =>
        schedule(changeNames[kind])
      );
      window.addEventListener(
        "pageshow",
        ({ persisted }) => {
          if (persisted) {
            schedule("pageshow");
          }
        },
        { signal }
      );
    },
  };
};
export type Pages = ReturnType<typeof createPages>;
