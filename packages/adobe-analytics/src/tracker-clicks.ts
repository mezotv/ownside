import { isCallable } from "@ownside/core/callable";

import { isWebAddress } from "./page-safety.js";
import type { Page } from "./page.js";
import { addressOf, isAddress } from "./tracker-links.js";
import { positive } from "./tracker-query.js";
import { isElement } from "./tracker-types.js";
import type { Tracker } from "./tracker-types.js";

const remembered = 10_000;
const ownTargets = new Set(["", "_parent", "_self", "_top"]);

/** Track links by themselves, and hold a click until its request has left. */
export const createClicks = (
  { host, later, signal }: Page,
  tracker: Tracker
) => {
  const replays = new WeakSet<Event>();
  let held: MouseEvent | undefined;
  let recent: Element | undefined;
  let forgetRecent: (() => void) | undefined;
  let cancelTimer: (() => void) | undefined;

  const release = () => {
    cancelTimer?.();
    cancelTimer = undefined;
    const { bodyClickFunction: action, bodyClickTarget: target } = tracker;
    const event = held;
    held = undefined;
    tracker.bodyClickFunction = 0;
    tracker.bodyClickTarget = 0;
    if (event && isElement(target)) {
      target.dispatchEvent(event);
    }
    if (isCallable(action)) {
      action();
    } else if (action && isElement(target)) {
      const address = addressOf(target);
      if (isWebAddress(address) || /^(?:mailto|tel):/iu.test(address)) {
        host.document.location.href = address;
      }
    }
  };
  const hold = (event: MouseEvent, target: Element) => {
    const link = target.closest("a, area");
    if (!link || !isAddress(addressOf(link)) || !addressOf(link)) {
      return;
    }
    const frame = link.getAttribute("target") ?? "";
    if (!ownTargets.has(frame) && frame !== host.name) {
      return;
    }
    const replay = new MouseEvent("click", {
      altKey: event.altKey,
      bubbles: event.bubbles,
      button: event.button,
      cancelable: event.cancelable,
      clientX: event.clientX,
      clientY: event.clientY,
      ctrlKey: event.ctrlKey,
      detail: event.detail,
      metaKey: event.metaKey,
      relatedTarget: event.relatedTarget,
      screenX: event.screenX,
      screenY: event.screenY,
      shiftKey: event.shiftKey,
      view: event.view,
    });
    // Page code recognizes a repeated click by this mark.
    Object.assign(replay, { s_fe: 1, [`s_fe_${tracker._in}`]: 1 });
    replays.add(replay);
    event.stopImmediatePropagation();
    event.preventDefault();
    tracker.bodyClickTarget = target;
    held = replay;
  };

  /** The time that a held click may wait is counted from the start of a request. */
  const started = () => {
    if ((tracker.useForcedLinkTracking && held) || tracker.bodyClickFunction) {
      cancelTimer?.();
      tracker.forcedLinkTrackingTimeout ||= 250;
      cancelTimer = later(
        positive(tracker.forcedLinkTrackingTimeout, 250),
        release
      );
    }
  };

  const handle = (event: MouseEvent, pending: () => number) => {
    const { target } = event;
    if (!isElement(target instanceof Element ? target : undefined)) {
      return;
    }
    // SAFETY: The check above accepts only elements.
    const element = target as Element;
    if (element === recent) {
      return;
    }
    recent = element;
    forgetRecent?.();
    forgetRecent = later(remembered, () => {
      recent = undefined;
    });
    const before = pending();
    tracker.clickObject = element;
    try {
      tracker.track();
    } catch {
      tracker.clickObject = 0;
    }
    if (before < pending() && tracker.useForcedLinkTracking) {
      hold(event, element);
      started();
    }
  };

  const listen = (body: HTMLElement, pending: () => number) => {
    const forcible = navigator.userAgent.includes("WebKit");
    let decided = !forcible;
    const click = (event: MouseEvent) => {
      if (document.querySelector("#cppXYctnr") || replays.has(event)) {
        return;
      }
      if (!decided) {
        // The first click fixes whether clicks are held.
        decided = true;
        body.removeEventListener(
          "click",
          click,
          !tracker.useForcedLinkTracking
        );
        if (!tracker.useForcedLinkTracking) {
          return;
        }
      } else if (!forcible) {
        tracker.useForcedLinkTracking = false;
      }
      handle(event, pending);
    };
    if (forcible) {
      tracker.useForcedLinkTracking = true;
      body.addEventListener("click", click, { capture: true, signal });
    }
    body.addEventListener("click", click, { signal });
  };
  const start = (pending: () => number) => {
    if (document.body) {
      listen(document.body, pending);
    } else {
      later(30, () => start(pending));
    }
  };
  return { release, start, started };
};
