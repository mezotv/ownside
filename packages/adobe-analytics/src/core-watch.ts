import { every } from "@ownside/core/client";

import { matchesProperties, matchesSelector } from "./core-match.js";
import type { ElementListener, createBubbling } from "./core-match.js";
import { describe, numberIn, wordOf } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Page } from "./page.js";
import type { EventRun, Trigger, Turbine } from "./satellite-types.js";

const refresh = 3000;
type Bubbling = ReturnType<typeof createBubbling>;
interface Watcher {
  settings: Items;
  trigger: Trigger;
}
const added = <Key, Entry>(groups: Map<Key, Entry[]>, key: Key, entry: Entry) =>
  groups.set(key, [...(groups.get(key) ?? []), entry]);

/** Find elements that appear on the page, once for each rule. */
export const createElementExists = ({ signal }: Page): EventRun => {
  const groups = new Map<string, Watcher[]>();
  const seen = new WeakSet<Element>();
  const look = () => {
    for (const [selector, watchers] of groups) {
      let left = watchers;
      for (const element of document.querySelectorAll(selector)) {
        if (!seen.has(element)) {
          seen.add(element);
          const found = left.filter(({ settings }) =>
            matchesProperties(element, settings.elementProperties)
          );
          left = left.filter((watcher) => !found.includes(watcher));
          for (const { trigger } of found) {
            trigger({ element, target: element });
          }
        }
        if (!left.length) {
          break;
        }
      }
      if (left.length) {
        groups.set(selector, left);
      } else {
        groups.delete(selector);
      }
    }
  };
  every(signal, refresh, look);
  return (settings, trigger) =>
    added(groups, wordOf(settings.elementSelector), { settings, trigger });
};

/** Watch elements enter the visible part of the page. */
export const createEntersViewport = (
  { later, signal }: Page,
  { logger }: Turbine
): EventRun => {
  const groups = new Map<string, Watcher[]>();
  const states = new WeakMap<
    Element,
    { cancel: (() => void)[]; done: Set<Watcher>; visible: boolean }
  >();
  const stateOf = (element: Element) => {
    const state = states.get(element) ?? {
      cancel: [],
      done: new Set(),
      visible: false,
    };
    states.set(element, state);
    return state;
  };
  const enter = (element: Element) => {
    const state = stateOf(element);
    if (state.visible) {
      return;
    }
    state.visible = true;
    const watchers = [...groups]
      .filter(([selector]) => matchesSelector(element, selector, logger.warn))
      .flatMap(([, group]) => group)
      .filter(
        (watcher) =>
          matchesProperties(element, watcher.settings.elementProperties) &&
          !state.done.has(watcher)
      );
    for (const watcher of watchers) {
      const { delay, frequency } = watcher.settings;
      const complete = () => {
        if (!frequency || frequency === "firstEntry") {
          state.done.add(watcher);
        }
        watcher.trigger({
          delay: delay === undefined ? undefined : numberIn(delay),
          element,
          target: element,
        });
      };
      if (numberIn(delay)) {
        state.cancel.push(later(numberIn(delay), complete));
      } else {
        complete();
      }
    }
  };
  const leave = (element: Element) => {
    const state = stateOf(element);
    state.visible = false;
    for (const cancel of state.cancel.splice(0)) {
      cancel();
    }
  };
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      (isIntersecting ? enter : leave)(target);
    }
  });
  const observe = (selectors: Iterable<string>) => {
    const all = [...selectors].join(",");
    for (const element of all ? document.querySelectorAll(all) : []) {
      observer.observe(element);
    }
  };
  const begin = () => {
    observe(groups.keys());
    every(signal, refresh, () => observe(groups.keys()));
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", begin, { signal });
  } else {
    begin();
  }
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return (settings, trigger) => {
    const selector = wordOf(settings.elementSelector);
    if (selector) {
      const known = groups.has(selector);
      added(groups, selector, { settings, trigger });
      if (!known && document.readyState !== "loading") {
        observe([selector]);
      }
    }
  };
};

/** Report a pointer that stays on an element. */
export const createHover = (
  { later, signal }: Page,
  bubbling: Bubbling
): EventRun => {
  const delays = new WeakMap<Element, Set<number>>();
  const groups = new Map<string, Set<(element: Element) => void>>();
  let polling = false;
  const wait = (target: Element, delay: number, task: () => void) => {
    if (!delay) {
      task();
      return;
    }
    const cancel = later(delay, () => {
      target.removeEventListener("mouseleave", cancel);
      task();
    });
    target.addEventListener("mouseleave", cancel, { once: true, signal });
  };
  const watch = (element: Element, wanted: Set<number>) => {
    element.addEventListener(
      "mouseenter",
      ({ target }) => {
        if (target instanceof Element) {
          for (const delay of wanted) {
            wait(target, delay, () =>
              bubbling.evaluate({}, target, { delay, element: target })
            );
          }
        }
      },
      { signal }
    );
  };
  const look = () => {
    for (const [selector, tasks] of groups) {
      for (const element of document.querySelectorAll(selector)) {
        for (const task of tasks) {
          task(element);
        }
      }
    }
  };
  return (settings, trigger) => {
    const delay = numberIn(settings.delay);
    bubbling.add(settings, (event) => {
      if (event.delay !== delay) {
        return false;
      }
      trigger(event);
    });
    const selector = wordOf(settings.elementSelector);
    const tasks = groups.get(selector) ?? new Set();
    tasks.add((element) => {
      if (!matchesProperties(element, settings.elementProperties)) {
        return;
      }
      const known = delays.get(element);
      const wanted = known ?? new Set();
      wanted.add(delay);
      if (!known) {
        delays.set(element, wanted);
        watch(element, wanted);
      }
    });
    groups.set(selector, tasks);
    if (!polling) {
      polling = true;
      every(signal, refresh, look);
    }
  };
};

/** Report media that has played for some seconds or a share of its length. */
export const createTimePlayed = (
  { signal }: Page,
  bubbling: Bubbling
): EventRun => {
  const last = new WeakMap<HTMLMediaElement, number>();
  const markers = new Map<string, { amount: number; unit: Item }>();
  document.addEventListener(
    "timeupdate",
    ({ target }) => {
      if (!(target instanceof HTMLMediaElement) || !target.seekable.length) {
        return;
      }
      const start = target.seekable.start(0);
      const length = target.seekable.end(0) - start;
      const played = target.currentTime - start;
      const before = last.get(target) ?? 0;
      for (const { amount, unit } of markers.values()) {
        const due = unit === "second" ? amount : length * (amount / 100);
        if (due > before && due <= played) {
          bubbling.evaluate({}, target, { amount, unit });
        }
      }
      last.set(target, played);
    },
    { capture: true, signal }
  );
  return (settings, trigger) => {
    const amount = numberIn(settings.amount);
    const { unit } = settings;
    markers.set(`${amount} ${String(unit)}`, { amount, unit });
    const listener: ElementListener = (event) => {
      if (event.amount !== amount || event.unit !== unit) {
        return false;
      }
      trigger(event);
    };
    bubbling.add(settings, listener);
  };
};

/** Compare data elements with their last value every second. */
export const createElementChange = (
  { signal }: Page,
  { getDataElementValue }: Turbine
): EventRun => {
  const triggers = new Map<string, Trigger[]>();
  const known = new Map<string, string | undefined>();
  every(signal, 1000, () => {
    for (const [name, group] of triggers) {
      const text = describe(getDataElementValue(name));
      if (text !== known.get(name)) {
        for (const trigger of group) {
          trigger({ dataElementName: name });
        }
        known.set(name, text);
      }
    }
  });
  return (settings, trigger) => {
    const name = wordOf(settings.name);
    if (!triggers.has(name)) {
      known.set(name, describe(getDataElementValue(name)));
    }
    added(triggers, name, trigger);
  };
};

/** Count the time that a page is visible. */
export const createTimeOnPage = ({ signal }: Page): EventRun => {
  const triggers = new Map<number, Trigger[]>();
  let total = 0;
  let resumed = 0;
  let stop: (() => void) | undefined;
  const count = () => {
    const now = Date.now();
    total += now - resumed;
    resumed = now;
    for (const [due, group] of triggers) {
      if (total >= due) {
        triggers.delete(due);
        for (const trigger of group) {
          trigger({ timeOnPage: due / 1000 });
        }
      }
    }
  };
  const resume = () => {
    stop?.();
    resumed = Date.now();
    stop = every(signal, 1000, count);
  };
  return (settings, trigger) => {
    if (!stop) {
      resume();
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) {
            stop?.();
            count();
          } else {
            resume();
          }
        },
        { capture: true, signal }
      );
    }
    added(triggers, numberIn(settings.timeOnPage) * 1000, trigger);
  };
};

/** Report zooming on touch devices that send gesture events. */
export const createZoomChange = ({ host, later, signal }: Page): EventRun => {
  const triggers: Trigger[] = [];
  const zoom = () => document.documentElement.clientWidth / host.innerWidth;
  const watch = () => {
    let last = zoom();
    let gestureEnd = 0;
    let cancel: (() => void) | undefined;
    const check = (method: string) => {
      const current = zoom();
      if (current === last) {
        return;
      }
      last = current;
      cancel?.();
      cancel = later(1000, () => {
        if (zoom() === last) {
          for (const trigger of triggers) {
            trigger({ method, zoom: last.toFixed(2) });
          }
        }
      });
    };
    document.addEventListener(
      "gestureend",
      () => {
        gestureEnd = Date.now();
        later(50, () => check("pinch"));
      },
      { signal }
    );
    document.addEventListener(
      "touchend",
      () => {
        if (!gestureEnd || Date.now() - gestureEnd >= 50) {
          later(250, () => check("double tap"));
        }
      },
      { signal }
    );
  };
  return (_, trigger) => {
    if (!triggers.length && "ongestureend" in host && "ontouchend" in host) {
      watch();
    }
    triggers.push(trigger);
  };
};
