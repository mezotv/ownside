import { copyValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { StepData, TraitData } from "./experience-types.js";

/** How the traits of new data differ from those that run now. */
export interface TraitChanges {
  /** Traits that only got other settings. */
  changed: Set<string>;
  /** Traits were added or taken away. */
  isOtherSet: boolean;
}
export interface StepUpdate {
  experience: TraitChanges;
  isOtherTheme: boolean;
}

const isSame = (one: Value, two: Value) =>
  JSON.stringify(copyValue(one)) === JSON.stringify(copyValue(two));

export const compareTraits = (
  before: TraitData[],
  after: TraitData[]
): TraitChanges => {
  const known = new Map(before.map((trait) => [trait.id, trait]));
  const kept = after.filter(({ id, type }) => known.get(id)?.type === type);
  return {
    changed: new Set(
      kept
        .filter(({ config, id }) => !isSame(known.get(id)?.config, config))
        .map(({ id }) => id)
    ),
    isOtherSet: kept.length < Math.max(before.length, after.length),
  };
};

/**
 * The data of a trait can be replaced while its hooks stay. A trait that new
 * data took away ends without settings, as in the original, so styles that it
 * set on the container stay.
 */
export const currentTrait = (
  traits: TraitData[],
  trait: TraitData
): TraitData =>
  traits.find(({ id }) => id === trait.id) ?? { ...trait, config: {} };

/** What a step on the page has to do again when its data changes. */
export const describeUpdate = (
  before: StepData,
  after: StepData,
  { experience, isOtherTheme }: StepUpdate
) => {
  const step = compareTraits(before.traits, after.traits);
  const isOtherSet = experience.isOtherSet || step.isOtherSet;
  const hasChanges = experience.changed.size > 0 || step.changed.size > 0;
  if (!isOtherTheme && !isOtherSet && hasChanges) {
    return {
      kind: "traits",
      only: new Set([...experience.changed, ...step.changed]),
    } as const;
  }
  if (
    isOtherTheme ||
    isOtherSet ||
    !isSame(before.data.actions, after.data.actions)
  ) {
    return { kind: "everything" } as const;
  }
  return isSame(before.content, after.content)
    ? undefined
    : ({ kind: "content" } as const);
};
