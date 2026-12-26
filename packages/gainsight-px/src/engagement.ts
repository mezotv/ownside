import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import type { AttributeCipher } from "./attribute-cipher.js";
import type { GlobalContext } from "./global-context.js";
import type { Hub } from "./hub.js";
import type { Run } from "./run.js";
import type { Settings } from "./settings.js";
import type { PxTrackedEvent } from "./tracker.js";
import type { Transport } from "./transport.js";
import type { Visitor } from "./visitor.js";

/** The parts of PX that engagements work with. */
export interface EngagementHost {
  readonly cipher: AttributeCipher;
  readonly globalContext: GlobalContext;
  readonly hub: Hub;
  readonly settings: Settings;
  /** Ends with a refusal. What waits or shows for this visitor ends with it. */
  readonly run: Run;
  readonly signal: AbortSignal;
  readonly transport: Transport;
  readonly visitor: Visitor;
  setUser: (user: Fields) => void;
  track: (event: PxTrackedEvent) => void;
  webContext: () => Fields;
}

/** The number, the public name and the priority of each type. */
export const engagementTypes = new Map(
  Object.entries({
    IN_APP_BOOLEAN_SURVEY: { id: 6, name: "Boolean", order: 6 },
    IN_APP_CAROUSEL: { id: 3, name: "Slider", order: 1 },
    IN_APP_CES_SURVEY: { id: 5, name: "CES", order: 5 },
    IN_APP_DIALOG: { id: 1, name: "Dialog", order: 3 },
    IN_APP_GUIDE: { id: 2, name: "Guide", order: 2 },
    IN_APP_MULTIPLE_QUESTION_SURVEY: {
      id: 8,
      name: "Multi Question",
      order: 8,
    },
    IN_APP_RATING_SURVEY: { id: 7, name: "Rating", order: 7 },
    IN_APP_SURVEY_NPS: { id: 4, name: "NPS", order: 4 },
  })
);
export interface Engagement {
  content: Fields;
  /** The answer of PX around the content. */
  fields: Fields;
  id: string;
  /** Facts of the link or article that opened the engagement. */
  origin?: Fields | undefined;
  type: string;
}
export const engagementOf = (value: Value, origin?: Fields): Engagement => {
  const fields = fieldsOf(value);
  const content = fieldsOf(fields.content);
  return {
    content,
    fields,
    id: textOf(fields.engagementId) ?? "",
    origin,
    type: textOf(content.contentType) ?? "",
  };
};
/** A step, a slide or a question of an engagement. */
export interface StepPlace {
  id: string;
  sequence: Value;
}

const activations = new Map(
  Object.entries({
    a: "Auto",
    b: "Badge",
    jo: "Journey Orchestrator",
    kc: "Bot",
  })
);
/** What listeners of the page learn about an engagement. */
export const publicFacts = (
  { fields, type }: Engagement,
  interaction: string
): Fields =>
  Object.fromEntries([
    ["engagementId", fields.engagementId],
    ["executionId", fields.executionId],
    ["executionTimestamp", fields.executionTimestamp],
    ["engagementType", engagementTypes.get(type)?.name],
    ["activation", activations.get(String(fields.activationType))],
    ["engagementName", fields.engagementName],
    ["interaction", interaction],
    ["identifyId", fields.ideId],
  ]);

/** Whether a person can put the engagement off. */
export const canSnooze = (engagement: Engagement, button: Value) => {
  const { activationType, activationTypes } = engagement.fields;
  const names = Array.isArray(activationTypes)
    ? activationTypes
    : String(activationTypes ?? "");
  return (
    (activationType === "a" && Boolean(fieldsOf(button).enabled)) ||
    names.includes("APPLICATION")
  );
};
export const isPositive = (value: Value) =>
  isPresent(value) && Number(value) > 0;
