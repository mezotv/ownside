import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { isMobileBrowser } from "./cta-config.js";

export type CtaTrigger =
  | "exit-intent"
  | "inactivity"
  | "mobile-exit-intent"
  | "scroll"
  | "wait";
interface Watch {
  run: () => void;
  signal: AbortSignal;
  value: number;
}
interface CloseWatcherHost {
  CloseWatcher?: new (options: { signal: AbortSignal }) => EventTarget;
}

const isAppleTouch = () =>
  /iPhone|iPad|iPod/iu.test(navigator.userAgent) ||
  (/Macintosh/iu.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const watchDelay = ({ run, signal, value }: Watch) => {
  const now = Number(document.timeline.currentTime ?? performance.now());
  later(signal, Math.max(value * 1000 - now, 0), run);
};
const watchScroll = ({ run, signal, value }: Watch) => {
  window.addEventListener(
    "scroll",
    () => {
      const { body, documentElement: root } = document;
      const height = Math.max(body.offsetHeight, body.scrollHeight);
      const screen = Math.max(window.innerHeight, root.clientHeight);
      const top = body.scrollTop || root.scrollTop;
      if ((100 * top) / (height - screen) >= value) {
        run();
      }
    },
    { capture: true, passive: true, signal }
  );
};
const watchInactivity = ({ run, signal, value }: Watch) => {
  let cancel = later(signal, value * 1000, run);
  const restart = () => {
    cancel();
    cancel = later(signal, value * 1000, run);
  };
  for (const type of [
    "mousedown",
    "mousemove",
    "keypress",
    "scroll",
    "touchstart",
  ]) {
    document.addEventListener(type, restart, { signal });
  }
};
const watchExit = ({ run, signal }: Watch) => {
  document.addEventListener(
    "mouseout",
    ({ clientY, relatedTarget }) => {
      if (!relatedTarget && clientY < 100) {
        run();
      }
    },
    { signal }
  );
};
/** The toolbar of Safari on iOS comes back when a visitor is about to leave. */
const watchToolbar = (
  view: VisualViewport,
  { run, signal }: Omit<Watch, "value">
) => {
  const heights = { landscape: 0, portrait: 0 };
  const side = () => (view.width > view.height ? "landscape" : "portrait");
  heights[side()] = view.height;
  let hasGrown = false;
  let moved = 0;
  let pressed = 0;
  view.addEventListener(
    "resize",
    () => {
      const turn = side();
      if (view.height > heights[turn]) {
        hasGrown = true;
        return;
      }
      heights[turn] = view.height;
      const now = Date.now();
      if (hasGrown && now - moved > 500 && now - pressed > 500) {
        run();
      }
    },
    { passive: true, signal }
  );
  const move = () => {
    moved = Date.now();
  };
  for (const type of ["touchmove", "backbutton", "menubutton"]) {
    document.addEventListener(type, move, { passive: true, signal });
  }
  document.addEventListener(
    "click",
    () => {
      pressed = Date.now();
    },
    { passive: true, signal }
  );
};
/** Phones have no pointer that leaves the page, so HubSpot looks for other signs. */
const watchMobileExit = ({ run, signal }: Watch) => {
  const { CloseWatcher }: CloseWatcherHost & Window = window;
  if (CloseWatcher) {
    new CloseWatcher({ signal }).addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
        run();
      },
      { signal }
    );
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        later(signal, 100, run);
      }
    },
    { passive: true, signal }
  );
  if (isAppleTouch()) {
    window.addEventListener("blur", run, { passive: true, signal });
    if (window.visualViewport) {
      watchToolbar(window.visualViewport, { run, signal });
    }
  }
};

/** Wait for the moments at which an account wants to show a call to action. */
export const followTriggers = (
  triggers: Fields,
  run: (trigger: CtaTrigger) => void,
  signal: AbortSignal
) => {
  const watch = (
    trigger: CtaTrigger,
    start: (watching: Watch) => void,
    value = 0
  ) => start({ run: () => run(trigger), signal, value });
  if (triggers.showOnPageScroll) {
    watch("scroll", watchScroll, Number(triggers.pageScrollPercentageTrigger));
  }
  if (triggers.showOnExitIntent) {
    if (isMobileBrowser()) {
      watch("mobile-exit-intent", watchMobileExit);
    } else {
      watch("exit-intent", watchExit);
    }
  }
  if (triggers.showAfterDelay) {
    watch("wait", watchDelay, Number(triggers.delayInSeconds));
  }
  if (triggers.showAfterInactivity) {
    watch("inactivity", watchInactivity, Number(triggers.inactivityInSeconds));
  }
};
