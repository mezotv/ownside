import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { FormValidation } from "./form-validation.js";
import type { GuideActivation } from "./guide-activation.js";
import type { GuideBadges } from "./guide-badges.js";
import type { GuideContent } from "./guide-content.js";
import type { GuideDeck } from "./guide-deck.js";
import { cleanLink, guideInLink } from "./guide-links.js";
import { isTooltip } from "./guide-model.js";
import { inTurn, mayShowNow, trainingLast } from "./guide-order.js";
import { matchesContent } from "./guide-places.js";
import type { GuideState } from "./guide-state.js";
import { continues, startOf } from "./guide-timing.js";
import type { Guide, GuideList, Step } from "./guide-types.js";
import { isGuideShown, isShown } from "./guide-types.js";
import { wantsDark } from "./guide-view.js";
import { fieldsAt, textAt } from "./paths.js";
import type { ResourceCenter } from "./resource-center.js";
import { findOne, matchesSelector } from "./selectors.js";
import { canScrollTo, isVisible } from "./visibility.js";

const roundDelay = 500;
const textMark = "#pendo-guide-container";
/** What the page can change about the size of texts without changing the guide. */
const textStyleOf = (step: Step) => {
  const container = step.view?.base.querySelector(textMark);
  if (!container?.textContent) {
    return;
  }
  const { fontSize, letterSpacing, lineHeight, wordSpacing } =
    window.getComputedStyle(container);
  return [fontSize, lineHeight, letterSpacing, wordSpacing].join(" ");
};
interface GuideLoopOptions {
  activation: GuideActivation;
  /** What the server said about the order and the pauses of guides. */
  answer: () => Fields;
  badges: GuideBadges;
  center: ResourceCenter;
  content: GuideContent;
  context: Context;
  deck: GuideDeck;
  forms: FormValidation;
  guides: GuideList;
  isActive: () => boolean;
  isLeader: () => boolean;
  /** Every round ends with it. */
  onRound: () => void;
  order: () => Value;
  state: GuideState;
}
const resumes = (guide: Guide) => !guide.attributes.doNotResume;
/** The target no longer matches its rule, or the place of an embedded guide is gone. */
const hasLostPlace = (
  { data, guide, target, view }: Step,
  badge: Element | undefined
) => {
  const selector = textAt(data, "elementPathRule");
  if (
    selector &&
    target &&
    target !== badge &&
    !matchesSelector(target, selector)
  ) {
    return true;
  }
  const host = textAt(guide.attributes, "embedConfig.selector");
  return Boolean(host && (!findOne(host) || !view?.base.isConnected));
};
/** Look at the page twice a second, and show, move or close guides. */
export const createGuideLoop = ({
  activation,
  answer,
  badges,
  center,
  content,
  context,
  deck,
  forms,
  guides,
  isActive,
  isLeader,
  onRound,
  order,
  state,
}: GuideLoopOptions) => {
  const { config, report, signal } = context;
  const textStyles = new WeakMap<Step, string>();
  let cancelRound: (() => void) | undefined;
  /** Show a step again when the page switches between its light and dark colors. */
  const redrawDark = (step: Step) => {
    const isChanged =
      textAt(step.attributes, "darkMode.selector") !== undefined &&
      wantsDark(step) !== step.isDark;
    if (isChanged) {
      deck.hide(step);
      deck.showStep(step, step.progress.seenReason ?? "auto");
    }
    return isChanged;
  };
  const checkStep = (step: Step) => {
    const { target, view } = step;
    if (step.isLocked || !view) {
      return;
    }
    const style = textStyleOf(step);
    const known = textStyles.get(step);
    if (style !== undefined && style !== known) {
      textStyles.set(step, style);
      if (known !== undefined) {
        view.redraw();
      }
    }
    if (redrawDark(step)) {
      return;
    }
    if (hasLostPlace(step, badges.of(step.guide)?.element)) {
      deck.hide(step);
      return;
    }
    const rules = step.data.elementContainsRulesList;
    const fits = !target || !rules || matchesContent(target, rules);
    if (isVisible(target) && fits) {
      view.place();
    } else if (!(isTooltip(step) && canScrollTo(target) && fits)) {
      deck.hide(step);
    }
  };
  const checkShown = () => {
    for (const guide of guides.all().filter((item) => isGuideShown(item))) {
      if (!guide.isResourceCenterModule) {
        for (const step of guide.steps) {
          checkStep(step);
        }
        if (guide.attributes.type === "group" && isGuideShown(guide)) {
          for (const step of guide.steps) {
            if (!isShown(step) && deck.canShow(step)) {
              deck.showStep(step, step.progress.seenReason ?? "auto");
            }
          }
        }
      }
    }
  };
  const showLinked = () => {
    const linked = deck.isAnyShown() ? undefined : guideInLink(guides);
    if (linked) {
      const { guide, step } = linked;
      if (
        step ? deck.showStep(step, "permalink") : deck.start(guide, "permalink")
      ) {
        guide.shownFromLink = true;
        cleanLink();
      }
    }
  };
  const showByThemselves = () => {
    showLinked();
    const all = guides.all();
    const last = state.last();
    const current = all.find((guide) => continues(guide, last));
    const waiting = [
      ...(current && resumes(current) ? [current] : []),
      ...all.filter(
        (guide) => guide.channel && resumes(guide) && continues(guide)
      ),
    ];
    for (const guide of waiting) {
      if (!deck.isAnyShown(guide.channel)) {
        const seenReason = guide.steps[0]?.progress.seenReason;
        const isStart = deck.entry(guide) === guide.steps[0];
        deck.start(
          guide,
          isStart && (seenReason === "auto" || seenReason === "repeatGuide")
            ? seenReason
            : "continue"
        );
      }
    }
    const mayStart =
      current && resumes(current) ? all.filter(({ channel }) => channel) : all;
    for (const guide of inTurn(
      mayStart,
      order(),
      config.flag("adoptPrioritizeAdoptGuides")
    )) {
      if (
        !deck.isAnyShown(guide.channel) &&
        mayShowNow(guide, state.throttle(), fieldsAt(answer(), "throttling"))
      ) {
        const start = startOf(guide, last);
        for (const step of start?.steps ?? []) {
          deck.showStep(step, start?.reason ?? "auto");
        }
      }
    }
  };
  const updateBadges = () => {
    const wanted = guides
      .all()
      .filter(
        ({ attributes, launch }) => launch.has("badge") || attributes.badge
      );
    badges.update(
      wanted.some(({ isTraining }) => !isTraining)
        ? trainingLast(wanted, config.flag("adoptPrioritizeAdoptGuides"))
        : wanted
    );
  };
  /** The guide loads its content again when it shows, so a failure can wait. */
  const fetchEarly = async (step: Step) => {
    try {
      await content.fetch(step);
    } catch {
      // See above.
    }
  };
  const prefetch = () => {
    if (config.flag("disablePrefetch")) {
      return;
    }
    for (const guide of guides.all()) {
      const [first] = guide.steps;
      const waits = badges.of(guide) !== undefined || guide.launch.has("dom");
      if (first && !first.content && waits) {
        void fetchEarly(first);
      }
    }
  };
  const round = () => {
    cancelRound?.();
    cancelRound = undefined;
    if (!isActive() || signal.aborted) {
      return;
    }
    if (guides.all().length > 0 && !state.hasLostFocus()) {
      try {
        checkShown();
        if (isLeader()) {
          showByThemselves();
        }
        updateBadges();
        center.update();
        updateBadges();
        activation.update(guides.all());
        prefetch();
        forms.update();
        onRound();
      } catch (error) {
        report(
          "Pendo could not update its guides",
          error instanceof Error ? error : undefined
        );
      }
    }
    cancelRound = later(signal, roundDelay, round);
  };
  return {
    round,
    stop() {
      cancelRound?.();
      cancelRound = undefined;
      forms.stop();
    },
    updateBadges,
  };
};
export type GuideLoop = ReturnType<typeof createGuideLoop>;
