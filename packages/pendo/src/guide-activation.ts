import { listOf, textOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { wasSeen } from "./guide-timing.js";
import type { Guide } from "./guide-types.js";
import { at, textAt } from "./paths.js";
import { findAll } from "./selectors.js";

const mostTargets = 50;
/** The page element whose clicks or hovers open a guide. */
export const activationSelector = (guide: Guide) =>
  textAt(guide.attributes, "activation.selector") ??
  textOf(guide.steps[0]?.data.elementPathRule);

interface GuideActivationOptions {
  context: Context;
  /** Clicks that moved a guide on do not open another. */
  isHandled: (event: Event) => boolean;
  /** Whether this guide took the event. */
  onActivate: (guide: Guide) => boolean;
  showsOnPage: (guide: Guide) => boolean;
}
/** Open guides when the visitor uses certain elements of the page. */
export const createGuideActivation = ({
  context: { config, signal },
  isHandled,
  onActivate,
  showsOnPage,
}: GuideActivationOptions) => {
  let watched = new Map<Element, { guides: Guide[]; stop: () => void }>();
  let used = new WeakSet<Event>();
  const activate = (event: Event, guides: Guide[], type: string) => {
    if (used.has(event) || isHandled(event)) {
      return;
    }
    const first = config.flag("adoptPrioritizeAdoptGuides");
    const rank = (guide: Guide) =>
      (guide.isTraining === first ? 0 : 2) +
      (guide.data.state === "staged" ? 0 : 1);
    const wanted = guides
      .filter(
        (guide) =>
          listOf(at(guide.attributes, "activation.event")).includes(type) &&
          !(
            at(guide.attributes, "dom.isOnlyShowOnce") &&
            guide.steps[0] &&
            wasSeen(guide.steps[0])
          )
      )
      .toSorted((one, other) => rank(one) - rank(other));
    if (wanted.some((guide) => onActivate(guide))) {
      used.add(event);
    }
  };
  const stopAll = () => {
    for (const { stop } of watched.values()) {
      stop();
    }
    watched = new Map();
    used = new WeakSet();
  };
  return {
    stopAll,
    /** Listen on the elements that the page has now. */
    update(all: Guide[]) {
      const found = new Map<Element, Guide[]>();
      for (const guide of all) {
        const selector = activationSelector(guide);
        if (
          guide.launch.has("dom") &&
          selector &&
          listOf(at(guide.attributes, "activation.event")).length > 0 &&
          showsOnPage(guide)
        ) {
          for (const element of findAll(selector).slice(0, mostTargets)) {
            found.set(element, [...(found.get(element) ?? []), guide]);
          }
        }
      }
      for (const [element, { stop }] of watched) {
        if (!found.has(element)) {
          stop();
          watched.delete(element);
        }
      }
      for (const [element, guides] of found) {
        const known = watched.get(element);
        if (known) {
          known.guides = guides;
        } else {
          const own = new AbortController();
          const entry = { guides, stop: () => own.abort() };
          watched.set(element, entry);
          const options = { signal: AbortSignal.any([signal, own.signal]) };
          const types = new Set(
            guides.flatMap((guide) =>
              listOf(at(guide.attributes, "activation.event")).map(String)
            )
          );
          for (const type of types) {
            element.addEventListener(
              type === "mouseover" ? "mouseenter" : type,
              (event) => activate(event, entry.guides, type),
              options
            );
          }
        }
      }
    },
  };
};
export type GuideActivation = ReturnType<typeof createGuideActivation>;
