import { later } from "@ownside/core/client";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import type { Frames } from "./frames.js";
import type { GuideContent } from "./guide-content.js";
import { isRemote } from "./guide-content.js";
import type { GuideEvents } from "./guide-events.js";
import {
  isAnnouncement,
  isEmbedded,
  isTooltip,
  isWhatsNew,
} from "./guide-model.js";
import { matchesContent, matchesPage, allowsDevice } from "./guide-places.js";
import type { GuideState, ThrottleName } from "./guide-state.js";
import { entryOf, isControlled, isOutsideDates } from "./guide-timing.js";
import type { Guide, GuideList, Step, StepView } from "./guide-types.js";
import { isGuideShown, isShown } from "./guide-types.js";
import type { GuideValidation } from "./guide-validation.js";
import { day } from "./numbers.js";
import { fieldsAt, textAt } from "./paths.js";
import { findOne } from "./selectors.js";
import { canScrollTo, isVisible } from "./visibility.js";

const throttled = new Set(["auto", "repeatGuide"]);
export interface AdvanceOptions {
  destination?: string | undefined;
  /** How many steps to move on. */
  steps?: number | undefined;
  /** Skip to the step without reporting those between. */
  skips?: boolean | undefined;
}
interface GuideDeckOptions {
  /** A badge of the guide can stand in for its target. */
  badgeOf: (step: Step) => Element | undefined;
  content: GuideContent;
  context: Context;
  draw: (step: Step) => StepView | undefined;
  events: GuideEvents;
  guides: GuideList;
  /** Other frames can show guides that this one cannot. */
  frames: Pick<
    Frames,
    | "hidden"
    | "hideOthers"
    | "allowsBadge"
    | "isHeldElsewhere"
    | "offers"
    | "show"
    | "throttled"
  >;
  /** Something is about to show, unless the page has no place for it. */
  onAttempt: (step: Step, reason: string) => void;
  /** Another frame shows the step. */
  onAnswered: () => void;
  /** The visitor finished or closed a guide. */
  onClosed: (step: Step) => void;
  /** Something closed, so look for the next guide. */
  onChange: () => void;
  onShown: (step: Step) => void;
  onHidden: (step: Step) => void;
  /** The address that page rules of guides are compared with. */
  pageAddress: () => string;
  /** Walkthroughs that begin anew after each page load. */
  startsOver: (guide: Guide) => boolean;
  state: GuideState;
  validation: GuideValidation;
}
const findTarget = (step: Step): Element | undefined => {
  const selector = textAt(step.data, "elementPathRule");
  return selector ? findOne(selector) : document.body;
};
/** Let a step show again. A delay that runs for it ends. */
const unlock = (step: Step) => {
  step.unlock?.();
  step.unlock = undefined;
  step.isLocked = false;
};
const isBusy = (step: Step) => step.isLocked && step.view === undefined;
/** Show and close guides, and keep what happened to each step. */
export const createGuideDeck = ({
  badgeOf,
  content,
  context,
  draw,
  events,
  guides,
  frames,
  onAnswered,
  onAttempt,
  onChange,
  onClosed,
  onHidden,
  onShown,
  pageAddress,
  startsOver,
  state,
  validation,
}: GuideDeckOptions) => {
  const { hub, report, signal } = context;
  const failures = new Map<string, number[]>();
  const placeOf = (step: Step) =>
    (step.guide.isWalkthrough && step.guide.attributes.type !== "building-block"
      ? undefined
      : badgeOf(step)) ?? findTarget(step);
  const showsOnPage = (step: Step) =>
    matchesPage(step.data.regexUrlRule, pageAddress());
  const isTaken = (step: Step, host: Element) =>
    guides.all().some((guide) => {
      const { method, selector } = fieldsAt(guide.attributes, "embedConfig");
      return (
        guide !== step.guide &&
        method === "replace" &&
        isGuideShown(guide) &&
        findOne(String(selector)) === host
      );
    });
  const hasPlace = (step: Step) => {
    if (step.staysHidden) {
      return false;
    }
    const trigger = textAt(step.data, "triggerElementPathRule");
    if (trigger && !isVisible(findOne(trigger))) {
      return false;
    }
    const target = findTarget(step);
    const rules = step.data.elementContainsRulesList;
    if (target && rules && !matchesContent(target, rules)) {
      return false;
    }
    if (isEmbedded(step.guide)) {
      const { method, selector } = fieldsAt(
        step.guide.attributes,
        "embedConfig"
      );
      const host = findOne(String(selector));
      if (!host || (method === "replace" && isTaken(step, host))) {
        return false;
      }
    }
    const place = placeOf(step);
    return isVisible(place) || (isTooltip(step) && canScrollTo(place));
  };
  const canShow = (step: Step) =>
    !isAnnouncement(step.guide) &&
    allowsDevice(step.guide) &&
    !isShown(step) &&
    showsOnPage(step) &&
    hasPlace(step);
  const hide = (step: Step, staysHidden = false) => {
    unlock(step);
    step.staysHidden ||= staysHidden;
    const { view } = step;
    if (view) {
      hub.trigger("beforeUnmount", step);
      step.view = undefined;
      view.remove();
      hub.trigger("unmounted", step);
    }
    onHidden(step);
    frames.hidden(step);
  };
  const hideGuide = (guide: Guide, staysHidden = false) => {
    const wasShown = isGuideShown(guide);
    for (const step of guide.steps) {
      step.staysHidden ||= staysHidden;
      if (isShown(step)) {
        hide(step);
      } else if (wasShown) {
        frames.hidden(step);
      }
    }
  };
  const record = (
    step: Step,
    kind: "active" | "advanced" | "dismissed" | "snoozed",
    more: { duration?: number; dismissCount?: number | undefined } = {}
  ) => {
    const { progress } = step;
    const now = Date.now();
    progress.seenState = kind;
    progress.lastSeenAt = now;
    const isOver = kind === "advanced" || kind === "dismissed";
    if (isOver && step.guide.attributes.doNotResume) {
      return;
    }
    state.record({
      guideId: step.guide.id,
      guideStepId: step.id,
      state: kind,
      time: now,
      ...((kind === "active"
        ? progress.seenReason
        : step.guide.steps[0]?.progress.seenReason) !== undefined && {
        seenReason:
          kind === "active"
            ? progress.seenReason
            : step.guide.steps[0]?.progress.seenReason,
      }),
      ...(kind === "advanced" &&
        progress.destinationStepId && {
          destinationStepId: progress.destinationStepId,
        }),
      ...(more.dismissCount !== undefined && {
        dismissCount: more.dismissCount,
      }),
      ...(kind === "snoozed" && {
        snoozeEndTime: now + Number(more.duration ?? 0),
      }),
    });
  };
  const throttle = (guide: Guide, name: ThrottleName) => {
    const reason = guide.steps[0]?.progress.seenReason ?? "";
    if (!guide.data.isMultiApp && !guide.channel && throttled.has(reason)) {
      const now = Date.now();
      state.markThrottle(name, now);
      frames.throttled(name, now);
    }
  };
  const markShown = (step: Step, reason: string) => {
    const wasSnoozed = step.guide.steps.filter(
      ({ progress }) => progress.seenState === "snoozed"
    );
    step.progress.seenReason = reason;
    events.seen(step, reason);
    record(step, "active");
    for (const item of wasSnoozed.filter((other) => other !== step)) {
      item.progress.snoozeEndTime = 0;
      events.snoozeCanceled(item, reason);
    }
    onShown(step);
  };
  const markControlled = (step: Step, reason: string) => {
    step.progress.seenReason = reason;
    step.progress.lastSeenAt = Date.now();
    if (isControlled(step)) {
      return;
    }
    events.notSeen(step, reason);
    for (const item of step.guide.steps) {
      item.progress.seenState = "notSeen";
    }
  };
  const drop = (guide: Guide) => {
    for (const step of guide.steps) {
      step.isRejected = true;
    }
    hideGuide(guide);
  };
  /** Give up on a guide that keeps failing. */
  const countFailure = (guide: Guide, error: Error) => {
    report(`Pendo could not show the guide "${guide.name || guide.id}"`, error);
    const times = [...(failures.get(guide.id) ?? []), Date.now()].slice(-5);
    failures.set(guide.id, times);
    const spent = (times.at(-1) ?? 0) - (times[0] ?? 0);
    if (times.length === 5 && spent <= 8000) {
      drop(guide);
    }
  };
  /** Get the content of the next step while the visitor reads this one. */
  const loadNext = async (step: Step) => {
    const { steps } = step.guide;
    const following = steps[steps.indexOf(step) + 1];
    if (!following || !isRemote(step)) {
      return;
    }
    try {
      await content.fetch(following);
    } catch {
      // The next step asks for its content again when it shows.
    }
  };
  const showNow = (step: Step, reason: string) => {
    onAttempt(step, reason);
    if (!canShow(step)) {
      return;
    }
    if (step.guide.control) {
      markControlled(step, "control");
      return;
    }
    // A listener of the page can end the permission here.
    if (!hub.trigger("beforeMount", step) || signal.aborted) {
      return;
    }
    step.target = placeOf(step);
    try {
      step.view = draw(step);
    } catch (error) {
      countFailure(step.guide, errorOf(error));
      return;
    }
    if (step.view) {
      void loadNext(step);
      markShown(step, reason);
      hub.trigger("mounted", step);
    }
  };
  /** Wait for the delay that its author set, unless the visitor asked for the guide. */
  const showSoon = (step: Step, reason: string) => {
    const delay = Number(step.guide.data.displayDelayMs) || 0;
    if (delay <= 0 || !throttled.has(reason)) {
      showNow(step, reason);
      return;
    }
    step.isLocked = true;
    step.unlock = later(signal, delay, () => {
      step.isLocked = false;
      step.unlock = undefined;
      showNow(step, reason);
    });
  };
  const loadAndShow = async (step: Step, reason: string) => {
    step.isLocked = true;
    try {
      await content.fetch(step);
      if (!(await validation.check(step.guide))) {
        // The step stays locked, so the guide keeps its place as in the original.
        step.isRejected = true;
        report(`The page refused the guide "${step.guide.name}"`);
        return;
      }
      if (step.isLocked && !signal.aborted) {
        step.isLocked = false;
        showSoon(step, reason);
      }
    } catch (error) {
      // A guide that fails its check stays locked too, and is not tried again.
      step.isRejected ||= content.isRefused(step);
      step.isLocked = step.isRejected;
      if (!signal.aborted) {
        report("Pendo could not load a guide", errorOf(error));
      }
    }
  };
  /** Show a step in this frame. The answer is a promise while its content loads. */
  const showHere = (step: Step, reason: string) => {
    if (step.guide.isFrameProxy) {
      return;
    }
    if (
      step.guide.control ||
      (step.content && validation.accepts(step.guide))
    ) {
      showSoon(step, reason);
    } else if (allowsDevice(step.guide) && showsOnPage(step)) {
      return loadAndShow(step, reason);
    }
  };
  const showElsewhere = async (step: Step, reason: string) => {
    if (isShown(step) || !frames.isHeldElsewhere(step.guide)) {
      return;
    }
    step.isLocked = true;
    const isElsewhere = await frames.show(step, reason);
    step.isLocked = false;
    if (isElsewhere) {
      onAnswered();
    }
  };
  const showAfter = async (
    loading: Promise<void>,
    step: Step,
    reason: string
  ) => {
    await loading;
    await showElsewhere(step, reason);
  };
  /** True when the step shows now, or as soon as it has its content. */
  const showStep = (step: Step, asked: string) => {
    const reason = isEmbedded(step.guide) ? "embed" : asked;
    // The page can keep a guide for longer than its permission lasts.
    if (signal.aborted) {
      return false;
    }
    if (step.isRejected || isShown(step)) {
      return isShown(step);
    }
    const loading = showHere(step, reason);
    if (loading) {
      void showAfter(loading, step, reason);
    } else {
      void showElsewhere(step, reason);
    }
    return isShown(step);
  };
  const isAnyShown = (channel?: string) =>
    guides
      .all()
      .some((guide) => guide.channel === channel && isGuideShown(guide));
  const hideChannel = (guide: Guide) => {
    if (!isAnyShown(guide.channel)) {
      return;
    }
    const isCenter = Boolean(guide.attributes.resourceCenter);
    const hidden: string[] = [];
    for (const other of guides.all()) {
      if (
        (isCenter
          ? Boolean(other.attributes.resourceCenter) && other !== guide
          : other.channel === guide.channel) &&
        isGuideShown(other)
      ) {
        hideGuide(other);
        hidden.push(other.id);
      }
    }
    if (!isCenter || hidden.length > 0) {
      frames.hideOthers(isCenter ? hidden : []);
    }
  };
  const entry = (guide: Guide) =>
    startsOver(guide) ? guide.steps[0] : entryOf(guide, state.last());
  /** Show the steps that a guide starts with. */
  const start = (guide: Guide, reason: string, first?: Step) => {
    if (guide.steps.some((step) => isControlled(step))) {
      return false;
    }
    if (!guide.isWalkthrough && !first) {
      for (const step of guide.steps) {
        showStep(step, reason);
      }
      return isGuideShown(guide);
    }
    const step = first ?? entry(guide);
    return step ? showStep(step, reason) : false;
  };
  /** Show a guide because of the visitor or the page, in place of the current one. */
  const show = (guide: Guide, reason: string, first?: Step) => {
    hideChannel(guide);
    return start(guide, reason, first);
  };
  const close = (step: Step) => {
    // A closed guide gives way to the next one, also in the same channel.
    for (const guide of guides.all()) {
      if (guide.channel === step.guide.channel) {
        hideGuide(guide);
      }
    }
    onChange();
  };
  const advance = (step: Step, options: AdvanceOptions = {}) => {
    const { destination, skips, steps: count = 1 } = options;
    if (
      signal.aborted ||
      isBusy(step) ||
      step.progress.seenState === "advanced"
    ) {
      return;
    }
    if (!hub.trigger("beforeAdvance", step)) {
      return;
    }
    const { guide } = step;
    let current = step;
    if (count > 1 && !destination) {
      const target = Math.min(step.index + count - 1, guide.steps.length - 1);
      const until = skips ? step.index + 1 : target;
      for (const passed of guide.steps.slice(step.index, until)) {
        events.advanced(passed, {
          reason: passed.progress.seenReason,
          skipped: passed !== step,
        });
        record(passed, "advanced");
      }
      current = guide.steps[target] ?? step;
    }
    const isLast = guide.steps.at(-1) === current;
    const dismissals = isLast
      ? (current.progress.dismissCount ?? 0) + 1
      : undefined;
    const next = destination ?? guide.steps[current.index + 1]?.id;
    throttle(guide, "finalAdvancedAutoAt");
    current.progress.destinationStepId = next;
    events.advanced(current, {
      destination: next,
      dismissals,
      skipped: current !== step,
    });
    current.progress.dismissCount = dismissals ?? current.progress.dismissCount;
    record(current, "advanced", { dismissCount: dismissals });
    close(step);
    if (!next) {
      onClosed(step);
    }
  };
  const previous = (step: Step, options: AdvanceOptions = {}) => {
    if (
      signal.aborted ||
      step.progress.seenState === "advanced" ||
      step.index === 0
    ) {
      return;
    }
    if (!hub.trigger("beforePrevious", step)) {
      return;
    }
    const destination =
      options.destination ??
      step.guide.steps[Math.max(0, step.index - (options.steps ?? 1))]?.id;
    step.progress.destinationStepId = destination;
    events.advanced(step, { destination });
    record(step, "advanced");
    close(step);
  };
  return {
    /** Report a step that another feature drew. */
    adopt(step: Step, view: StepView | undefined, reason: string) {
      step.view = view;
      markShown(step, reason);
      hub.trigger("mounted", step);
    },
    advance,
    /** Whether a list, such as that of a resource center, can offer the guide. */
    canList(guide: Guide) {
      const [step] = guide.steps;
      if (frames.offers(guide) && frames.allowsBadge()) {
        return true;
      }
      return (
        !guide.isFrameProxy &&
        step !== undefined &&
        !guide.control &&
        (guide.launch.has("launcher") || isWhatsNew(guide)) &&
        showsOnPage(step) &&
        allowsDevice(guide) &&
        hasPlace(step) &&
        !isOutsideDates(guide)
      );
    },
    canShow,
    canTime: (step: Step) =>
      allowsDevice(step.guide) && !isAnnouncement(step.guide),
    dismiss(step: Step, { staysHidden = false } = {}) {
      if (
        signal.aborted ||
        isBusy(step) ||
        step.progress.seenState === "dismissed"
      ) {
        return;
      }
      if (!hub.trigger("beforeDismiss", step)) {
        return;
      }
      if (staysHidden) {
        hide(step, true);
        return;
      }
      const dismissals = (step.progress.dismissCount ?? 0) + 1;
      throttle(step.guide, "latestDismissedAutoAt");
      events.dismissed(step, dismissals);
      step.progress.dismissCount = dismissals;
      record(step, "dismissed", { dismissCount: dismissals });
      hide(step);
      onClosed(step);
      onChange();
    },
    drop,
    /** The step that a walkthrough shows first. */
    entry,
    findTarget,
    goTo(step: Step, destination: string | undefined) {
      const target = step.guide.steps.find(({ id }) => id === destination);
      if (!target || target === step) {
        return;
      }
      if (target.index > step.index) {
        advance(step, { destination: target.id });
      } else {
        previous(step, { destination: target.id });
      }
    },
    hasPlace,
    hide,
    hideAll() {
      for (const guide of guides.all()) {
        hideGuide(guide);
      }
    },
    hideGuide,
    isAnyShown,
    /** An announcement needs no closing, so it is over as soon as it was seen. */
    markAnnounced(step: Step) {
      const { progress } = step;
      events.announced(step);
      progress.seenReason = "whatsnew";
      record(step, "active");
      progress.seenReason = "advanced";
      record(step, "advanced");
      hub.trigger("mounted", step);
    },
    markControlled,
    placeOf,
    previous,
    show,
    /** Show a step here because another frame asked for it. */
    async showLocal(step: Step, reason: string) {
      if (!signal.aborted && !step.isRejected && !isShown(step)) {
        await showHere(step, reason);
      }
      return step.view !== undefined || step.isLocked;
    },
    showStep,
    showsOnPage,
    snooze(step: Step, duration: number = day) {
      if (
        signal.aborted ||
        isBusy(step) ||
        step.progress.seenState === "snoozed"
      ) {
        return;
      }
      if (!hub.trigger("beforeSnooze", step)) {
        return;
      }
      step.progress.snoozeEndTime = Date.now() + duration;
      throttle(step.guide, "latestSnoozedAutoAt");
      events.snoozed(step, duration);
      record(step, "snoozed", { duration });
      hide(step);
      onClosed(step);
      onChange();
    },
    start,
    unlock,
  };
};
export type GuideDeck = ReturnType<typeof createGuideDeck>;
