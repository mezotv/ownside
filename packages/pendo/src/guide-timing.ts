import type { Value } from "@ownside/core/values";
import { fieldsOf, isNumber, listOf, numberOf } from "@ownside/core/values";

import type { Guide, LastStep, Step } from "./guide-types.js";
import { hour } from "./numbers.js";
import { at, fieldsAt } from "./paths.js";

const continuationLifetime = 12 * hour;
const numberAt = (guide: Guide, path: string) => numberOf(at(guide.data, path));

export const isExpired = (guide: Guide) => {
  const end = numberAt(guide, "expiresAfter");
  return Boolean(end) && Date.now() > Number(end);
};
export const isOutsideDates = (guide: Guide) => {
  const start = numberAt(guide, "showsAfter");
  return isExpired(guide) || (Boolean(start) && Date.now() < Number(start));
};
/** Guides can keep to hours of the day, for every day of the week. */
const isOutsideHours = (guide: Guide) => {
  const days: Value = at(guide.data, "schedule.days");
  if (!days) {
    return false;
  }
  const now = new Date();
  const time = now.getHours() * 60 + now.getMinutes();
  const today = Array.isArray(days)
    ? days[now.getDay()]
    : fieldsOf(days)[now.getDay()];
  return !listOf(today)
    .map((item) => fieldsOf(item))
    .some(
      ({ endMin, startMin }) =>
        time >= Number(startMin) && time < Number(endMin)
    );
};
export const isSnoozed = ({ progress }: Step) =>
  progress.seenState === "snoozed" &&
  Boolean(progress.snoozeEndTime) &&
  Date.now() <= Number(progress.snoozeEndTime);
const isGuideSnoozed = (guide: Guide) =>
  guide.steps.some((step) => isSnoozed(step));
const snoozeEnded = (guide: Guide) => {
  for (const { progress } of guide.steps) {
    if (progress.seenState === "dismissed") {
      return false;
    }
    if (
      progress.seenState === "snoozed" &&
      progress.snoozeEndTime &&
      Date.now() > progress.snoozeEndTime
    ) {
      return true;
    }
  }
  return false;
};
export const returnsFromSnooze = (guide: Guide) =>
  !isOutsideDates(guide) && snoozeEnded(guide);
export const waitsForHours = (guide: Guide) =>
  isOutsideHours(guide) && snoozeEnded(guide);

const dismissals = (guide: Guide) => {
  let total = 0;
  for (const { progress } of guide.steps) {
    total += progress.dismissCount ?? 0;
  }
  return total;
};
const mayRepeat = (guide: Guide) => {
  const { interval, maxDismissals } = fieldsAt(guide.data, "redisplay");
  const most = numberOf(maxDismissals);
  const isDone = most !== undefined && most !== 0 && dismissals(guide) >= most;
  return isNumber(interval) && !isOutsideDates(guide) && !isDone
    ? interval
    : undefined;
};
export const repeatsGuide = (guide: Guide) => {
  const interval = mayRepeat(guide);
  const last = Math.max(
    0,
    ...guide.steps.map(({ progress }) => progress.lastSeenAt ?? 0)
  );
  return (
    interval !== undefined &&
    !isGuideSnoozed(guide) &&
    last > 0 &&
    Date.now() - last >= interval
  );
};
const repeatsStep = (step: Step) => {
  const interval = mayRepeat(step.guide);
  const { lastSeenAt } = step.progress;
  return (
    interval !== undefined &&
    Boolean(lastSeenAt) &&
    !isSnoozed(step) &&
    Date.now() - Number(lastSeenAt) >= interval
  );
};

const isOver = ({ progress }: Step) =>
  progress.seenState === "advanced" || progress.seenState === "dismissed";
export const wasSeen = (step: Step) => isOver(step);
export const isControlled = ({ guide, progress }: Step) =>
  guide.control && progress.seenState === "notSeen";
const startsStep = (step: Step) =>
  repeatsStep(step) ||
  (!isControlled(step) && !isSnoozed(step) && !isOver(step));

const afterStored = ({ steps }: Guide) => {
  let [current] = steps;
  for (const step of steps) {
    const latest = current?.progress.lastSeenAt;
    if (
      latest !== undefined &&
      step.progress.lastSeenAt !== undefined &&
      step.progress.lastSeenAt > latest
    ) {
      current = step;
    }
  }
  if (!current || isSnoozed(current)) {
    return;
  }
  const { destinationStepId, seenState } = current.progress;
  if (seenState === "active" || seenState === "snoozed") {
    return current;
  }
  if (seenState !== "advanced") {
    return;
  }
  return destinationStepId
    ? steps.find(({ id }) => id === destinationStepId)
    : steps[current.index + 1];
};
const afterLast = ({ steps }: Guide, last: LastStep) => {
  const current = steps.find(({ id }) => id === last.guideStepId);
  if (!current || last.state === "dismissed") {
    return;
  }
  if (last.state === "active" || last.state === "snoozed") {
    return current;
  }
  return last.state === "advanced" && last.destinationStepId
    ? steps.find(({ id }) => id === last.destinationStepId)
    : steps[current.index + 1];
};
/** The step that a visitor reached in a walkthrough. */
export const nextStep = (guide: Guide, last?: LastStep) => {
  if (!guide.isWalkthrough || isGuideSnoozed(guide)) {
    return;
  }
  if (!last) {
    return afterStored(guide);
  }
  const isOld =
    Boolean(last.time) &&
    Date.now() - Number(last.time) > continuationLifetime &&
    !guide.attributes.isOnboarding;
  return isOld ? undefined : afterLast(guide, last);
};
export const continues = (guide: Guide, last?: LastStep) => {
  const next = nextStep(guide, last);
  const state = last ? last.state : next?.progress.seenState;
  return Boolean(next) && !(state === "snoozed" && waitsForHours(guide));
};

const reasonOf = (step: Step) => (repeatsStep(step) ? "repeatGuide" : "auto");
/** Which step to start with, and why, when a guide shows by itself. */
export const startOf = (
  guide: Guide,
  last?: LastStep
): { reason: string; steps: Step[] } | undefined => {
  if (!guide.launch.has("auto") || waitsForHours(guide)) {
    return;
  }
  const [first] = guide.steps;
  if (!first) {
    return;
  }
  if (!guide.isWalkthrough) {
    const steps = guide.steps.filter((step) => startsStep(step));
    return isOutsideDates(guide) || steps.length === 0
      ? undefined
      : { reason: reasonOf(steps[0] ?? first), steps };
  }
  const repeats = repeatsGuide(guide);
  if (repeats || returnsFromSnooze(guide)) {
    return {
      reason: repeats ? "repeatGuide" : "auto",
      steps: [nextStep(guide, last) ?? first],
    };
  }
  return guide.steps.every((step) => startsStep(step))
    ? { reason: reasonOf(first), steps: [first] }
    : undefined;
};
/** The step that `show` starts with. */
export const entryOf = (guide: Guide, last?: LastStep) =>
  (guide.channel ? nextStep(guide) : nextStep(guide, last)) ?? guide.steps[0];

export const isGuideComplete = ({ isWalkthrough, steps }: Guide) => {
  const last = steps.at(-1);
  return isWalkthrough
    ? Boolean(last && isOver(last))
    : steps.every((step) => isOver(step));
};
/** Steps that only help an onboarding do not count. */
export const isHelperStep = ({ data }: Step) =>
  String(data.content ?? "").includes("PENDO_HELPER_STEP");
export const countSteps = ({ steps }: Guide) =>
  steps.filter((step) => !isHelperStep(step)).length;
export const countSeenSteps = ({ steps }: Guide) =>
  steps.filter((step) => isOver(step)).length;
