import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { createDelay } from "./delay.js";

const quiet = 300;
const shortest = 1000;

/** Report the scroll position and the time on the page when the visitor leaves. */
export const watchInteractions = (scope: Scope, activity: ActivityLog) => {
  let deepest = { documentHeight: 0, maxScroll: 0, time: Date.now() };
  let shown = Date.now();
  let reported = false;
  const delay = createDelay(scope);
  scope.listen(document, "scroll", () => {
    delay.set(() => {
      deepest = {
        documentHeight:
          document.documentElement.scrollHeight - window.innerHeight,
        maxScroll: window.scrollY,
        time: Date.now(),
      };
    }, quiet);
  });
  const report = () => {
    if (reported) {
      return;
    }
    reported = true;
    if (activity.idle()) {
      return;
    }
    const duration = Date.now() - shown;
    if (duration >= shortest) {
      activity.track("INTERACTION", {
        payload: { duration },
        type: "TIME_SPENT",
      });
    }
    if (deepest.maxScroll !== 0) {
      activity.track("INTERACTION", {
        maxScrollInteraction: deepest,
        type: "MAX_SCROLL",
      });
    }
  };
  scope.listen(window, "pagehide", report);
  scope.listen(window, "beforeunload", report);
  scope.listen(document, "visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      report();
    } else {
      reported = false;
      shown = Date.now();
    }
  });
};
