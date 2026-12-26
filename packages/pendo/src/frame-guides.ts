import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFields, listOf } from "@ownside/core/values";

import { inOrder } from "./field-order.js";
import type { Guide, LastStep, Step } from "./guide-types.js";

const pick = (source: Fields, names: string): Fields => {
  const known = new Set(names.split(" "));
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name, value]) => known.has(name) && value !== undefined
    )
  );
};
const describeStep = ({ data, guide, id, progress }: Step): Fields =>
  pick(
    { ...data, ...progress, guideId: guide.id, id },
    "id guideId type seenReason seenState lastSeenAt lastUpdatedAt dismissCount snoozeEndTime regexUrlRule pageId elementPathRule triggerElementPathRule elementContainsRulesList"
  );
/** What other frames need to know about a guide to put it in order and to ask for it. */
export const describeGuide = (
  guide: Guide,
  offers: { center: boolean; launcher: boolean }
): Fields => ({
  ...pick(
    { ...guide.data, channel: guide.channel },
    "id name launchMethod isMultiStep control lastUpdatedAt language state polls redisplay channel schedule"
  ),
  _shouldBeAddedToLauncher: offers.launcher,
  _shouldBeAddedToResourceCenter: offers.center,
  attributes: pick(
    {
      ...guide.attributes,
      device: inOrder("mobile desktop", fieldsOf(guide.attributes.device)),
    },
    "overrideAutoThrottling priority isAnnouncement resourceCenter device sharedServiceVersion embedConfig activation"
  ),
  steps: guide.steps.map((step) => describeStep(step)),
});

/** Guides come as a list, or by their ID when a frame describes itself. */
export const guidesIn = (value: Fields[string]): Fields =>
  Object.fromEntries(
    (isFields(value) ? Object.values(value) : listOf(value)).map((item) => {
      const guide = fieldsOf(item);
      return [String(guide.id), guide];
    })
  );
/** Keep what a visitor did with a step in the description of its guide. */
export const noteProgress = (guides: Fields, seen: LastStep) => {
  const step = listOf(fieldsOf(guides[String(seen.guideId)]).steps)
    .map((item) => fieldsOf(item))
    .find(({ id }) => id === seen.guideStepId);
  if (!step) {
    return;
  }
  step.seenState = seen.state;
  step.lastSeenAt = seen.time;
  for (const name of ["seenReason", "dismissCount", "snoozeEndTime"]) {
    if (seen[name]) {
      step[name] = seen[name];
    }
  }
};
