import type { Scope } from "@ownside/widget/scope";

import type { Trigger } from "./scenario.js";

const edge = 20;
const settle = 1000;
const leaving = "exit-intent";
const staying = "normal-intent";
type Stop = () => void;
interface Running {
  stops: Stop[];
}
interface Watch {
  /** Resolves when the visitor is about to leave. */
  done: Promise<null>;
  stop: Stop;
}
const isTouch = () => "ontouchstart" in window || navigator.maxTouchPoints > 0;
const intentOf = (): string | undefined => {
  // SAFETY: Any script can write the history state. Only one text is compared.
  const state = history.state as { wisepops?: string } | null;
  return state?.wisepops;
};

/** Run once when the pointer leaves through the top of the window. */
const watchPointer = (scope: Scope, task: () => void) => {
  scope.timeout(() => {
    const remove = scope.listen(
      document.documentElement,
      "mouseleave",
      (event) => {
        if (event.clientY <= edge) {
          remove();
          task();
        }
      }
    );
  }, settle);
};
/** Run once when the browser shows its address bar after a scroll up. */
const watchToolbar = (scope: Scope, task: () => void) => {
  let height = window.innerHeight;
  let landscape = window.innerHeight < window.innerWidth;
  const remove = scope.listen(window, "resize", () => {
    const next = window.innerHeight < window.innerWidth;
    if (landscape === next && window.innerHeight < height) {
      remove();
      task();
    }
    landscape = next;
    height = window.innerHeight;
  });
};

const createWatch = (scope: Scope, start: (done: () => void) => Stop[]) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const inner: Running = { stops: [] };
  const stop = () => {
    for (const cleanup of inner.stops.splice(0)) {
      cleanup();
    }
  };
  inner.stops = start(() => {
    stop();
    resolve(null);
  });
  scope.add(stop);
  return { done: promise, stop } satisfies Watch;
};
const reach = 60;
const top = 10;
const speed = -1.2;
const kept = 5;
const toolbar = 20;
const timeLimit = 20_000;
/** The pointer moves quickly toward the top or leaves there. */
const quickPointer = (scope: Scope) =>
  createWatch(scope, (done) => {
    let points: { time: number; y: number }[] = [];
    const root = document.documentElement;
    return [
      scope.listen(root, "mousemove", ({ clientY }) => {
        points = [...points, { time: Date.now(), y: clientY }].slice(-kept);
        const [before, last] = points.slice(-2);
        if (before && last && last.time !== before.time && last.y < reach) {
          const pace = (last.y - before.y) / (last.time - before.time);
          if (pace < speed) {
            done();
          }
        }
      }),
      scope.listen(root, "mouseleave", ({ clientY }) => {
        if (clientY <= top) {
          done();
        }
      }),
    ];
  });
/** The visitor goes back. An extra history entry makes that visible. */
const backNavigation = (scope: Scope) =>
  createWatch(scope, (done) => {
    history.replaceState({ wisepopsExitIntent: "current" }, "");
    history.pushState({ wisepopsExitIntent: "marker" }, "");
    return [
      scope.listen(window, "popstate", ({ state }) => {
        if (state?.wisepopsExitIntent === "current") {
          done();
          history.pushState({ wisepopsExitIntent: "marker" }, "");
        }
      }),
    ];
  });
const scrollToTop = (scope: Scope) =>
  createWatch(scope, (done) => {
    if (!isTouch() && !window.matchMedia("(pointer: coarse)").matches) {
      return [];
    }
    let height = window.innerHeight;
    let landscape = window.innerHeight < window.innerWidth;
    return [
      scope.listen(window, "resize", () => {
        const next = window.innerHeight < window.innerWidth;
        if (landscape === next && height - window.innerHeight > toolbar) {
          done();
        }
        landscape = next;
        height = window.innerHeight;
      }),
    ];
  });
const longVisit = (scope: Scope) =>
  createWatch(scope, (done) => [scope.timeout(done, timeLimit)]);
type Signal = (scope: Scope) => Watch;
const signals = new Map<string, Signal>(
  Object.entries<Signal>({
    back_to_top: scrollToTop,
    close_tab: backNavigation,
    mouse_leave: quickPointer,
    timeout: longVisit,
  })
);
const never = () => Promise.withResolvers<null>().promise;

/** Wait for the first of the signals that the service chose for a visitor. */
export const watchSignals = async (scope: Scope, names: string[]) => {
  const watches = names.flatMap((name) => {
    const start = signals.get(name);
    return start ? [start(scope)] : [];
  });
  if (!watches.length) {
    return never();
  }
  await Promise.race(watches.map(({ done }) => done));
  for (const watch of watches) {
    watch.stop();
  }
  return null;
};

/** Notice when a visitor is about to leave the page. */
export const createExit = (scope: Scope, isMobile: () => boolean) => {
  let pending = Promise.withResolvers<null>();
  let renew: (() => Promise<null>) | undefined;
  /** Returns true when it kept the visitor on the page. */
  let back: (() => boolean) | undefined;
  scope.listen(window, "popstate", ({ state }) => {
    if (state?.wisepops === leaving) {
      scope.timeout(() => {
        if (!back?.()) {
          history.back();
        }
      }, 0);
    }
  });
  const exit = {
    /** Listen for the back button on the first page of a visit. */
    onBack(task: () => boolean, pageviews: number) {
      back = task;
      if (pageviews !== 1 || intentOf() === staying) {
        return;
      }
      const stops: Stop[] = [];
      const mark = () => {
        history.replaceState({ wisepops: leaving }, "");
        if (intentOf() === leaving) {
          for (const stop of stops.splice(0)) {
            stop();
          }
          history.pushState({ wisepops: staying }, "");
        }
      };
      // Browsers ignore history entries that a page adds without a gesture.
      stops.push(
        scope.listen(window, "touchend", mark),
        scope.listen(window, "touchstart", mark)
      );
      if (isTouch()) {
        mark();
      }
    },
    /** Watch again, because the visitor went to another page of the site. */
    reset() {
      if (renew) {
        pending = Promise.withResolvers<null>();
        pending.resolve(renew());
      }
    },
    set(promise: Promise<null>) {
      pending.resolve(promise);
    },
    setRenew(factory: () => Promise<null>) {
      renew = factory;
    },
    wait: () => pending.promise,
    /** Start watching. The promise resolves with the first sign of leaving. */
    watch(trigger: Trigger, pageviews: () => number) {
      const start = () => {
        const { promise, resolve } = Promise.withResolvers<null>();
        let fired = false;
        const fire = () => {
          const first = !fired;
          fired = true;
          resolve(null);
          return first;
        };
        watchPointer(scope, fire);
        if (isMobile()) {
          if (trigger.exitScrollup) {
            watchToolbar(scope, fire);
          }
          if (trigger.exitBackButton !== false) {
            exit.onBack(fire, pageviews());
          }
        }
        return promise;
      };
      const promise = start();
      exit.setRenew(start);
      exit.set(promise);
      return promise;
    },
  };
  return exit;
};
export type Exit = ReturnType<typeof createExit>;
export { never };
