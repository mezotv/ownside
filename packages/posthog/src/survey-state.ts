import { readStorage, writeStorage } from "@ownside/core/storage";

import { isMissing } from "./values.js";
import type { Properties, Value } from "./values.js";

export const surveyEvents = {
  dismissed: "survey dismissed",
  sent: "survey sent",
  shown: "survey shown",
} as const;

export interface SurveyRound {
  id: string;
  /** Repeated surveys count their rounds. */
  iteration?: number | undefined;
}
const roundOf = (properties: Properties): SurveyRound => ({
  id: String(properties.$survey_id),
  iteration: Number(properties.$survey_iteration) || undefined,
});

/** Name a stored entry for one round of a survey. */
export const roundKey = (prefix: string, { id, iteration }: SurveyRound) =>
  iteration && iteration > 0 ? `${prefix}${id}_${iteration}` : `${prefix}${id}`;
const seenKey = (round: SurveyRound) => roundKey("seenSurvey_", round);
export const markSeen = (round: SurveyRound) =>
  writeStorage("localStorage", seenKey(round), "true");
export const wasSeen = (round: SurveyRound) =>
  Boolean(readStorage("localStorage", seenKey(round)));

const lastShownKey = "lastSeenSurveyDate";
export const markShown = () =>
  writeStorage("localStorage", lastShownKey, new Date().toISOString());
export const lastShown = () => {
  const saved = readStorage("localStorage", lastShownKey);
  return saved ? new Date(saved) : undefined;
};

/** Forget which surveys this browser showed. */
export const forgetSurveys = () => {
  writeStorage("localStorage", lastShownKey, null);
  try {
    for (const key of Object.keys(globalThis.localStorage)) {
      if (
        /^(?:abandonedSurvey|completedSurvey|inProgressSurvey|seenSurvey)_/u.test(
          key
        )
      ) {
        writeStorage("localStorage", key, null);
      }
    }
  } catch {
    // The browser refuses storage, so nothing is stored.
  }
};

export const interactionName = (
  { id, iteration }: SurveyRound,
  action: "dismissed" | "responded"
) =>
  iteration && iteration > 0
    ? `$survey_${action}/${id}/${iteration}`
    : `$survey_${action}/${id}`;

/** Person properties that PostHog derives from a survey event. */
export const surveyPerson = (
  event: string,
  properties: Properties
): Record<string, Value> | undefined => {
  if (event === surveyEvents.shown) {
    return { $survey_last_seen_date: new Date().toISOString() };
  }
  if (
    (event !== surveyEvents.sent && event !== surveyEvents.dismissed) ||
    isMissing(properties)
  ) {
    return;
  }
  const round = roundOf(properties);
  markSeen(round);
  const action = event === surveyEvents.sent ? "responded" : "dismissed";
  return { [interactionName(round, action)]: true };
};
