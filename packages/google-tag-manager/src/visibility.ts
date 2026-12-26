import { every } from "@ownside/core/client";

import { describeElement } from "./elements.js";
import type { Listener } from "./listener.js";
import { isTrue } from "./values.js";

const step = 100;
interface Sight {
  first?: number;
  hasFired: boolean;
  recent?: number;
  stop?: () => void;
  total: number;
}

const findAll = (selectorType: string, text: string): Element[] => {
  if (selectorType !== "CSS") {
    const element = document.querySelector(`#${CSS.escape(text)}`);
    return element ? [element] : [];
  }
  try {
    return [...document.querySelectorAll(text)];
  } catch {
    return [];
  }
};

/** Report elements that stay on the screen, by how much of them shows and how long. */
export const listenForVisibility: Listener =
  ({ push, signal, startedAt }) =>
  (trigger, settings) => {
    const ratio = (Number(settings.onScreenRatio) || 50) / 100;
    const needed = isTrue(settings.useOnScreenDuration)
      ? Number(settings.onScreenDuration) || 0
      : 0;
    const { firingFrequency: frequency } = settings;
    const selectorType = String(settings.selectorType);
    const text = String(
      selectorType === "CSS" ? settings.elementSelector : settings.elementId
    );
    const sights = new Map<Element, Sight>();
    let elements: Element[] = [];
    const sightOf = (element: Element) => {
      const sight = sights.get(element) ?? { hasFired: false, total: 0 };
      sights.set(element, sight);
      return sight;
    };
    const rest = (sight: Sight) => {
      sight.stop?.();
      delete sight.stop;
    };
    const finished = new AbortController();
    const active = AbortSignal.any([signal, finished.signal]);
    const complete = (sight: Sight) => {
      sight.hasFired = true;
      rest(sight);
      if (frequency === "ONCE") {
        finished.abort();
        for (const other of sights.values()) {
          rest(other);
        }
      }
    };
    const watch = (element: Element, sight: Sight, shown: number) => {
      const look = () => {
        const now = Date.now() - startedAt();
        sight.recent ??= now;
        sight.first ??= now;
        sight.total += step;
        if (sight.total >= needed) {
          const { first, recent } = sight;
          complete(sight);
          push({
            ...describeElement("gtm.elementVisibility", element, [trigger]),
            "gtm.visibleFirstTime": first,
            "gtm.visibleLastTime": recent,
            "gtm.visibleRatio": Math.round(shown * 1000) / 10,
            "gtm.visibleTime": needed,
          });
        }
      };
      if (sight.stop) {
        return;
      }
      if (needed === 0) {
        look();
      }
      if (!sight.hasFired) {
        sight.stop = every(active, step, look);
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { intersectionRatio, target } of entries) {
          const sight = sightOf(target);
          if (intersectionRatio < ratio) {
            rest(sight);
            if (frequency === "MANY_PER_ELEMENT" && sight.hasFired) {
              sight.hasFired = false;
              sight.total = 0;
            }
            delete sight.recent;
          } else if (!active.aborted && !sight.hasFired) {
            watch(target, sight, intersectionRatio);
          }
        }
      },
      { threshold: [ratio] }
    );
    const scan = () => {
      const found = findAll(selectorType, text);
      const isSame =
        selectorType === "CSS"
          ? found.length === elements.length
          : found[0] === elements[0];
      if (isSame) {
        return;
      }
      for (const element of elements) {
        rest(sightOf(element));
      }
      elements = found;
      observer.disconnect();
      for (const element of elements) {
        observer.observe(element);
      }
    };
    const changes = isTrue(settings.useDomChangeListener)
      ? new MutationObserver(scan)
      : undefined;
    changes?.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    active.addEventListener(
      "abort",
      () => {
        observer.disconnect();
        changes?.disconnect();
      },
      { once: true }
    );
    scan();
  };
