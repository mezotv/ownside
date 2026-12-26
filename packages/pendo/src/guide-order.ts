import type { Fields, Value } from "@ownside/core/values";
import { isNumber, isText, listOf } from "@ownside/core/values";

import { returnsFromSnooze } from "./guide-timing.js";
import type { Guide } from "./guide-types.js";
import { hour, minute } from "./numbers.js";

/** Whether a guide may show although another one just did. */
const ignoresPause = (guide: Guide) =>
  Boolean(guide.attributes.overrideAutoThrottling) || returnsFromSnooze(guide);
export const trainingLast = (guides: Guide[], first: boolean) => {
  const training = guides.filter(({ isTraining }) => isTraining);
  const rest = guides.filter(({ isTraining }) => !isTraining);
  return first ? [...training, ...rest] : [...rest, ...training];
};
/** The guides that show by themselves, in the order in which they get their turn. */
export const inTurn = (
  guides: Guide[],
  order: Value,
  putsTrainingFirst: boolean
) => {
  const waiting = new Map(
    guides
      .filter(({ launchMethod }) => launchMethod.includes("auto"))
      .map((guide) => [guide.id, guide])
  );
  const sorted: Guide[] = [];
  for (const id of listOf(order).filter(isText)) {
    const guide = waiting.get(id);
    if (guide) {
      sorted.push(guide);
      waiting.delete(id);
    }
  }
  sorted.push(...waiting.values());
  const turn = [
    ...sorted.filter((guide) => ignoresPause(guide)),
    ...sorted.filter((guide) => !ignoresPause(guide)),
  ];
  return guides.some(({ isTraining }) => isTraining)
    ? trainingLast(turn, putsTrainingFirst)
    : turn;
};
const nextTime = (last: number, { interval, unit }: Fields) => {
  if (!isNumber(interval)) {
    return;
  }
  switch (String(unit ?? "").toLowerCase()) {
    case "minute": {
      return last + interval * minute + 1;
    }
    case "hour": {
      return last + interval * hour + 1;
    }
    case "day": {
      const date = new Date(Math.max(last, 0));
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() + interval);
      return date.getTime();
    }
    // no default
  }
};
/** Accounts can leave a pause between guides that show by themselves. */
export const mayShowNow = (guide: Guide, last: number, throttling: Fields) => {
  if (ignoresPause(guide) || !throttling.enabled || !Number.isFinite(last)) {
    return true;
  }
  const next = nextTime(last, throttling);
  return next === undefined || Number.isNaN(next) || next <= Date.now();
};
