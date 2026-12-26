import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";
import {
  isFields,
  isNumber,
  isText,
  listOf,
  parseValue,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { inOrder } from "./field-order.js";
import { second } from "./numbers.js";
import { historyName } from "./store.js";
import type { TrackedEvent } from "./topics.js";

const deadDelay = 500;
const visibleDelay = 250;
const errorWindow = 100;
const mostClicks = 9;
const mostErrors = 4;
const rageCount = 4;
const rageDistance = 30;
const turnWindow = 7 * second;
const longestMessage = 1500;
const fieldTags = new Set(["INPUT", "TEXTAREA"]);
const observerNoise =
  /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/u;

interface Click {
  activeElement: Element | null;
  target: EventTarget | null;
  timeStamp: number;
  tracked: TrackedEvent;
}
const mark = (event: TrackedEvent, kind: string) => {
  const kinds = listOf(event.frustrationTypes);
  if (!kinds.includes(kind)) {
    event.frustrationTypes = [...kinds, kind];
    return true;
  }
  return false;
};

/** Notice clicks that do nothing, repeat, or end in an error, and quick returns. */
export const startFrustration = ({
  config,
  events,
  hub,
  signal,
  tabStore,
}: Context) => {
  let calm = true;
  let selecting = false;
  let clicks: Click[] = [];
  const errors: ErrorEvent[] = [];
  const dead = new Set<() => void>();
  let rage: { count: number; time: number; x: number; y: number } | undefined;

  const add = (event: TrackedEvent, kind: string) => {
    if (mark(event, kind)) {
      events.flushLater();
    }
  };
  /** Something changed, so recent clicks had an effect. */
  const respond = (delay = deadDelay) => {
    calm = false;
    for (const cancel of dead) {
      cancel();
    }
    dead.clear();
    later(signal, delay, () => {
      calm = true;
    });
  };
  const forgetClicks = (now = performance.now()) => {
    clicks = clicks.filter((click) => now - click.timeStamp <= errorWindow);
    if (clicks.length > 0) {
      later(signal, errorWindow, () => forgetClicks());
    }
  };
  const explain = (error: ErrorEvent) => {
    if (observerNoise.test(error.message)) {
      return;
    }
    const target = document.activeElement;
    const click = clicks.find(
      (item) =>
        (item.target === target || item.activeElement === target) &&
        error.timeStamp - item.timeStamp < errorWindow
    );
    if (!click) {
      if (!errors.includes(error)) {
        errors.unshift(error);
        errors.length = Math.min(errors.length, mostErrors);
      }
      return;
    }
    const waiting = events
      .recent()
      .find(
        (event) =>
          event.type === "click" &&
          event.browser_time === click.tracked.browser_time
      );
    if (waiting) {
      // SAFETY: The log holds the tracked events themselves.
      add(waiting as TrackedEvent, "errorClick");
      if (config.flag("errorClickLogging")) {
        waiting.errorClickLog = error.message.slice(0, longestMessage);
      }
    }
  };
  const watchDead = (tracked: TrackedEvent, event: MouseEvent) => {
    const { target } = event;
    const isLink =
      target instanceof Element &&
      memberOf(target, "tagName") === "A" &&
      target.hasAttribute("href");
    const isField =
      target instanceof Element && fieldTags.has(memberOf(target, "tagName"));
    if (calm && !selecting && target && !isField && !isLink) {
      const cancel = later(signal, deadDelay, () => {
        dead.delete(cancel);
        add(tracked, "deadClick");
      });
      dead.add(cancel);
    }
  };
  const watchRage = (
    tracked: TrackedEvent,
    { clientX: x, clientY: y }: MouseEvent
  ) => {
    const time = tracked.browser_time;
    const continues =
      rage &&
      time - rage.time <= second &&
      Math.abs(rage.x - x) <= rageDistance &&
      Math.abs(rage.y - y) <= rageDistance;
    if (rage && continues) {
      rage.count += 1;
      rage.time = time;
    } else {
      rage = { count: 1, time, x, y };
    }
    if (rage.count === rageCount) {
      rage = undefined;
      add(tracked, "rageClick");
    }
  };
  const watchTurn = (tracked: TrackedEvent) => {
    const visits = listOf(parseValue(tabStore.read(historyName))).filter(
      (item) => isFields(item)
    );
    const [first, last] = visits;
    if (
      first &&
      last &&
      isText(first.url) &&
      isNumber(first.browser_time) &&
      first.url === tracked.url &&
      last.url !== tracked.url &&
      tracked.browser_time - first.browser_time <= turnWindow
    ) {
      add(tracked, "uTurn");
    }
    const next: Fields[] = [
      ...visits.slice(-1),
      { browser_time: tracked.browser_time, url: tracked.url },
    ].map((visit) => inOrder("url browser_time", visit));
    tabStore.write(historyName, JSON.stringify(next));
  };
  hub.on("eventCaptured", ({ event, tracked }) => {
    if (tracked.type === "click" && event instanceof MouseEvent) {
      watchDead(tracked, event);
      clicks = [
        {
          activeElement: document.activeElement,
          target: event.target,
          timeStamp: event.timeStamp,
          tracked,
        },
        ...clicks.slice(0, mostClicks - 1),
      ];
      later(signal, errorWindow, () => forgetClicks());
      for (const error of errors) {
        explain(error);
      }
      watchRage(tracked, event);
    } else if (tracked.type === "load") {
      watchTurn(tracked);
    } else if (tracked.type === "submit" || tracked.type === "change") {
      respond();
    } else if (
      tracked.type === "focus" &&
      event?.target instanceof Element &&
      fieldTags.has(memberOf(event.target, "tagName"))
    ) {
      respond();
    }
  });
  return {
    /** Watch for what a click causes. Only clicks need it. */
    watchPage() {
      const options = { capture: true, signal };
      addEventListener("error", explain, options);
      addEventListener("scroll", () => respond(), options);
      addEventListener("fullscreenchange", () => respond(), options);
      addEventListener(
        "visibilitychange",
        () => respond(visibleDelay),
        options
      );
      addEventListener(
        "selectionchange",
        () => {
          const selected = Boolean(document.getSelection()?.toString());
          if (selecting || selected) {
            respond();
            selecting = selected;
          }
        },
        options
      );
      const observer = new MutationObserver(() => respond());
      observer.observe(document.documentElement, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      signal.addEventListener("abort", () => observer.disconnect(), {
        once: true,
      });
    },
  };
};
export type Frustration = ReturnType<typeof startFrustration>;
