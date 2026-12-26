import { later } from "@ownside/core/client";

import { scrollToElement } from "./guide-scroll.js";
import type { GuideStep } from "./guide-steps.js";
import { isMapped } from "./guide-steps.js";
import { findAnywhere } from "./selectors.js";
import type { Settings } from "./settings.js";
import { isShown } from "./visibility.js";

const pause = 500;
const longest = 15_000;
export const elementOf = ({ rule }: GuideStep, settings: Settings) =>
  findAnywhere(rule, settings) ?? undefined;

export interface SearchContext {
  onFound: (element?: Element) => void;
  /** Runs when time is up, before `onFound` gets nothing. */
  onMissing: (time: number) => void;
  settings: Settings;
  signal: AbortSignal;
}
/** Wait until the element of a step is on the page. */
export const lookForElement = (step: GuideStep, context: SearchContext) => {
  const { onFound, onMissing, settings, signal } = context;
  if (!isMapped(step)) {
    onFound();
    return;
  }
  const { autoScroll, searchTimeout } = step.fields;
  const limit = Number(searchTimeout) > 0 ? Number(searchTimeout) : longest;
  const start = Date.now();
  const look = () => {
    const element = elementOf(step, settings);
    if (element && autoScroll) {
      scrollToElement(element, settings);
    }
    const time = Date.now() - start;
    if (time > limit) {
      onMissing(time);
      onFound();
    } else if (element && isShown(element)) {
      onFound(element);
    } else {
      later(signal, pause, look);
    }
  };
  look();
};
