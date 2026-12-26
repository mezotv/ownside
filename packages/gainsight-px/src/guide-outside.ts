import type { Engagement } from "./engagement.js";
import { isInBlocker } from "./guide-overlay.js";
import { elementOf } from "./guide-search.js";
import type { GuideStep } from "./guide-steps.js";
import { isFilled } from "./guide-steps.js";
import type { Hub } from "./hub.js";
import type { Settings } from "./settings.js";
import { isShown } from "./visibility.js";

const calm = 300;
const afterClick = 1500;
const goesOn = ["REDIRECT", "SHOW_NEXT", "GO_TO_STEP", "END_GUIDE"];
const leaves = ["REDIRECT", "SHOW_ON_NEXT_PAGE"];

export interface OutsideContext {
  close: () => void;
  element: Element;
  engagement: Engagement;
  hub: Hub;
  settings: Settings;
  signal: AbortSignal;
  step: GuideStep;
}
const isOwn = (target: EventTarget | null) =>
  target instanceof Element &&
  (target.closest(".px-engagement-wrapper-guide") !== null ||
    isInBlocker(target));

/** Close a tooltip once its element goes away, or people click elsewhere. */
export const closeFromOutside = ({
  close,
  element,
  engagement,
  hub,
  settings,
  signal,
  step,
}: OutsideContext) => {
  const trigger = String(step.navigation.nextStepTrigger);
  const action = String(step.navigation.nextButtonAction);
  const closeWhenGone = () => {
    const found = elementOf(step, settings);
    if (!signal.aborted && !(found && isShown(found))) {
      close();
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver((changes) => {
    const isForeign = changes.some(({ target }) => {
      const { className = "", id = "" } =
        target instanceof HTMLElement ? target : {};
      return !`${className} ${id}`.includes("apt");
    });
    // Only the last change of a series counts, also when PX made it.
    clearTimeout(timer);
    timer = isForeign ? setTimeout(closeWhenGone, calm) : undefined;
  });
  observer.observe(settings.root, {
    attributeFilter: ["style", "class"],
    childList: true,
    subtree: true,
  });
  const listeners: (() => void)[] = [];
  const onClick = (listener: (target: EventTarget | null) => void) =>
    document.addEventListener(
      "click",
      ({ target }) => {
        if (!isFilled(engagement, step) && !isOwn(target)) {
          listener(target);
        }
      },
      { signal }
    );
  const isInside = (target: EventTarget | null) =>
    target instanceof Node && element.contains(target);
  const watchPages = () => {
    listeners.push(hub.on("pageview", closeWhenGone));
  };
  if (trigger === "NAVIGATION_CLICK" && goesOn.includes(action)) {
    if (action === "REDIRECT") {
      watchPages();
    }
    onClick((target) => {
      if (!isInside(target)) {
        close();
        return;
      }
      setTimeout(() => {
        if (!signal.aborted && !isShown(element)) {
          close();
        }
      }, afterClick);
    });
  } else if (
    trigger === "ELEMENT_HOVER" ||
    trigger === "INPUT_TEXT_COMPLETION" ||
    (trigger === "ELEMENT_CLICK" && [...goesOn, ...leaves].includes(action))
  ) {
    if (trigger === "ELEMENT_CLICK" && leaves.includes(action)) {
      watchPages();
    }
    onClick((target) => {
      if (!isInside(target)) {
        close();
      }
    });
  }
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      observer.disconnect();
      for (const stop of listeners) {
        stop();
      }
    },
    { once: true }
  );
};
