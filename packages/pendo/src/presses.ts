import { memberOf } from "@ownside/core/forms";

import type { Context } from "./context.js";
import { parentOf, targetOf } from "./element-facts.js";

const ownIds = /^(?:pendo-g-|(?:pendo-base|pendo-resource-center-container)$)/u;
const ownClasses =
  /(?:^|\s)_pendo-(?:guide|badge|launcher|launcher-badge)_(?:\s|$)/u;
export const belongsToGuide = (source: Node | undefined) => {
  for (let node: Node | null = source ?? null; node; node = parentOf(node)) {
    if (
      node instanceof Element &&
      (ownIds.test(memberOf(node, "id")) ||
        ownClasses.test(
          memberOf(node, "getAttribute").call(node, "class") ?? ""
        ))
    ) {
      return true;
    }
  }
  return false;
};

/**
 * A press on an element that then moves or disappears never becomes a click. Report the
 * press as a click in that case.
 */
export const watchPresses = (
  { config, signal }: Context,
  report: (event: Event, from: string) => void
) => {
  const name = "onpointerdown" in window ? "pointer" : "mouse";
  const removals = config.flag("syntheticClicks.elementRemoval");
  const changes = config.flag("syntheticClicks.targetChanged");
  const options = { capture: true, signal };
  let press: Event | undefined;
  let start: Node | undefined;
  let reported = false;
  let observer: MutationObserver | undefined;
  const send = () => {
    if (press) {
      report(press, `${name}down`);
      press = undefined;
    }
  };
  const release = () => {
    observer?.disconnect();
    observer = undefined;
  };
  document.addEventListener(
    `${name}down`,
    (event) => {
      reported = false;
      press = event;
      start = targetOf(event);
      if (removals) {
        release();
        const target = start;
        observer = new MutationObserver(() => {
          if (target && !memberOf(target, "isConnected")) {
            send();
            release();
          }
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      }
    },
    options
  );
  document.addEventListener(
    `${name}up`,
    (event) => {
      reported = false;
      if (!press || !start || start === targetOf(event)) {
        return;
      }
      if (belongsToGuide(start)) {
        press = undefined;
        release();
      } else if (changes && memberOf(start, "isConnected")) {
        reported = true;
        send();
      }
    },
    options
  );
  signal.addEventListener("abort", release, { once: true });
  return {
    /** Tell whether a press already stood for the click that now follows. */
    replaces(event: Event) {
      const replaced = event.type === "click" && reported;
      if (event.type === "click") {
        press = undefined;
        reported = false;
        release();
      }
      return replaced;
    },
  };
};
