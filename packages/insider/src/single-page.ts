import { later } from "@ownside/core/client";

import type { Bus } from "./bus.js";
import { debug, LEVEL } from "./debug.js";
import type { Device } from "./device.js";
import { EVENTS } from "./events.js";
import type { PartnerSettings } from "./settings.js";
import { debounced } from "./triggers.js";

export interface RestartCondition {
  /** Milliseconds between the change and the new start. */
  delay?: number;
  /** Start again when the page's address changed. */
  listenUrlChange?: boolean;
}
export interface RestartConditions {
  conditions?: RestartCondition[];
  desktop?: { conditions?: RestartCondition[] };
  mobile?: { conditions?: RestartCondition[] };
  /** Milliseconds without a change of the page before the tag looks. Defaults to 100. */
  mutationDelay?: number;
  /** The element to watch. Defaults to `body`. */
  referenceElement?: string;
}

const conditionsOf = (
  { conditions, desktop, mobile }: RestartConditions,
  isDesktop: boolean
) => {
  if (conditions) {
    return conditions;
  }
  if (!desktop && !mobile) {
    return [{ listenUrlChange: true }];
  }
  return (isDesktop ? desktop : mobile)?.conditions ?? [];
};

const elementOf = (selector: string) => {
  try {
    return document.querySelector(selector) ?? document;
  } catch {
    return document;
  }
};

/** Start the tag again when a single-page site shows another page. */
export const followSinglePage = (
  signal: AbortSignal,
  {
    bus,
    device: { isDesktop },
    partner,
  }: { bus: Bus; device: Device; partner: PartnerSettings }
) => {
  const isOn = isDesktop
    ? partner.desktopSinglePageStatus
    : partner.mobileSinglePageStatus;
  if (!isOn) {
    return;
  }
  const settings = partner.apiInitConditions || {};
  const conditions = conditionsOf(settings, isDesktop);
  const delay =
    (isDesktop
      ? partner.desktopSinglePageApiDelay
      : partner.mobileSinglePageApiDelay) ?? 0;
  let address = location.href;
  let hasChanged = false;
  const check = debounced(signal, settings.mutationDelay || 100, () => {
    if (address !== location.href) {
      address = location.href;
      hasChanged = true;
    }
    const condition = conditions.find(
      ({ listenUrlChange }) => listenUrlChange && hasChanged
    );
    if (condition) {
      debug(
        "Condition group is true : %s",
        LEVEL.debug,
        JSON.stringify(condition)
      );
      hasChanged = false;
      later(signal, condition.delay || delay, () =>
        bus.dispatch(EVENTS.reinitialize)
      );
    }
  });
  bus.on(signal, "init-manager:mutation-callback", check);
  const observer = new MutationObserver(check);
  observer.observe(elementOf(settings.referenceElement || "body"), {
    childList: true,
    subtree: true,
  });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
