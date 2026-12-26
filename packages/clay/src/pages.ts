import { randomId } from "@ownside/core/crypto";
import { observeRoutes } from "@ownside/core/page";
import type { Fields } from "@ownside/core/values";

import { focusTimer, seconds } from "./focus.js";

const entryPeriod = 10_000;
const mostEntries = 15;
const shortestVisit = 1000;

const address = () => location.href.split("#")[0] ?? "";

export interface PageListener {
  limited: () => void;
  report: (view: Fields, stage: "enter" | "exit") => void;
}

/** Follow the pages of a visit, including client-side navigation. */
export const pageTracker = (signal: AbortSignal) => {
  let listener: PageListener | undefined;
  let id = randomId();
  let entered = new Date();
  let timer = focusTimer(signal);
  let entries: number[] = [];
  let url = address();
  let lastEntry = 0;
  let isStarted = false;
  let hasLeft = false;
  let sessionId: string | undefined;
  const describe = (): Fields => ({
    pageViewId: id,
    referrer: document.referrer,
    title: document.title,
    url: location.href,
  });
  let page = describe();

  const view = (stage: "enter" | "exit") => {
    const isExit = stage === "exit";
    if (!isExit) {
      page = describe();
    }
    listener?.report(
      {
        ...page,
        pageEngagementSegments: isExit ? timer.segments() : [],
        pageViewId: id,
        stage,
        timestamp: entered.toISOString(),
        totalFocusTimeOnPage: isExit ? timer.seconds() : 0,
        totalTimeOnPage: isExit ? seconds(Date.now() - entered.getTime()) : 0,
      },
      stage
    );
  };
  const enter = () => {
    id = randomId();
    entered = new Date();
    timer.stop();
    timer = focusTimer(signal);
    sessionId = undefined;
    view("enter");
  };
  const move = () => {
    const now = Date.now();
    entries = entries.filter((time) => time > now - entryPeriod);
    if (entries.length >= mostEntries) {
      listener?.limited();
      return;
    }
    entries.push(now);
    view("exit");
    url = address();
    hasLeft = false;
    lastEntry = now;
    enter();
  };
  const check = () => {
    if (address() !== url) {
      move();
    }
  };
  const leave = () => {
    if (!hasLeft) {
      hasLeft = true;
      view("exit");
    }
  };
  return {
    current: () => page,
    /** Report the page again under a new ID, such as when a new session starts. */
    enter,
    focus: () => timer.seconds(),
    /** Report a page view that the address does not show. */
    manual() {
      if (isStarted && Date.now() - lastEntry >= shortestVisit) {
        move();
      }
    },
    get sessionId() {
      return sessionId;
    },
    set sessionId(value: string | undefined) {
      sessionId = value;
    },
    start(next: PageListener) {
      listener = next;
      isStarted = true;
      lastEntry = Date.now();
      enter();
      const { navigation }: { navigation?: EventTarget } = window;
      if (navigation) {
        // This also reports routes that do not call the methods of `history`.
        navigation.addEventListener("currententrychange", check, { signal });
      } else {
        observeRoutes(signal, ["push", "replace", "pop"], check);
      }
      for (const name of ["beforeunload", "pagehide"]) {
        window.addEventListener(name, leave, { once: true, signal });
      }
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "visible") {
            check();
          }
        },
        { signal }
      );
    },
  };
};
