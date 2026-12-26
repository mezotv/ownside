import { randomBetween } from "./guide-shuffle.js";
import {
  arrayOf,
  isItems,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { readPredicate } from "./triggers.js";
import type { CompoundTrigger, Predicate } from "./triggers.js";

export interface Choice {
  label: string;
  metadata: string;
}
export interface Feedback {
  allowMultiple: boolean;
  buttonText: string | undefined;
  choices: Choice[];
  content: string;
  description: string;
  isRandomized: boolean;
  /** Whether an empty answer is accepted differs between the form and its result. */
  isRequired: boolean;
  isStrictlyRequired: boolean;
  longestText: number;
  placeholder: string | undefined;
  rankingOptions: string[];
  ratingHighLabel: string;
  ratingLowLabel: string;
  ratingMax: number | undefined;
  ratingMin: number | undefined;
  ratingStyle: Item;
  type: string;
}
export interface GuideAction {
  condition: Item;
  /** Undefined for actions that this version does not know. */
  feedback: Feedback | undefined;
  uuid: string | undefined;
}
export interface GuideTrigger extends Predicate {
  /** Tested once when the guide is registered, instead of for each event. */
  device: CompoundTrigger | undefined;
}
export interface Cadence {
  isEnabled: boolean;
  unit: string;
  value: number;
}
export interface GuideStep {
  actions: GuideAction[];
  delay: Cadence;
  isPersistent: boolean;
  isRepeatable: boolean;
  name: Item;
  retriggers: Record<"completed" | "dismissed" | "in_progress", Cadence>;
  triggers: GuideTrigger[];
  uuid: string;
}
export interface Guide {
  name: string | undefined;
  placement: string;
  primaryColor: string;
  progressStyle: string;
  radius: number;
  /** What the server sent, which the next page of the tab reads again. */
  source: Items;
  steps: GuideStep[];
  uuid: string;
}

const simpleStep = "simpleStep";
export const defaultColor = "#26293F";
export const defaultRadius = 12;

const readTexts = (value: Item) => arrayOf(value).filter(isString);
const readFeedback = (value: Item): Feedback => {
  const fields = itemsOf(value);
  return {
    allowMultiple: Boolean(fields.allowMultiple),
    buttonText: stringOf(fields.buttonText) || undefined,
    choices: arrayOf(fields.multipleChoices).map((choice) => ({
      label: stringOf(member(choice, "label")) ?? "",
      metadata: stringOf(member(choice, "metadata")) ?? "",
    })),
    content: stringOf(fields.content) ?? "",
    description: stringOf(fields.description) ?? "",
    isRandomized: Boolean(fields.randomizeOptionOrder),
    isRequired: fields.required !== false,
    isStrictlyRequired: Boolean(fields.required),
    longestText: numericOf(fields.maxInputLength) || 1000,
    placeholder: stringOf(fields.placeholder),
    rankingOptions: readTexts(fields.rankingOptions),
    ratingHighLabel: stringOf(fields.ratingHighLabel) ?? "",
    ratingLowLabel: stringOf(fields.ratingLowLabel) ?? "",
    ratingMax: numericOf(fields.ratingMax),
    ratingMin: numericOf(fields.ratingMin),
    ratingStyle: fields.ratingStyle,
    type: stringOf(fields.responseType) || "TEXT",
  };
};
const readTriggers = (value: Item) =>
  arrayOf(value).map((entry): GuideTrigger => {
    const predicate = readPredicate(entry);
    const { compoundTrigger } = predicate;
    const isDevice =
      member(entry, "predicate") === "compoundTrigger" &&
      compoundTrigger?.type === "devicetypeandname";
    return { ...predicate, device: isDevice ? compoundTrigger : undefined };
  });
const readCadence = (fields: Items, name: string): Cadence => ({
  isEnabled: Boolean(fields[`${name}Enabled`]),
  unit: stringOf(fields[`${name}Unit`]) ?? "",
  value: numericOf(fields[`${name}Value`]) ?? Number.NaN,
});
const readStep = (value: Item): GuideStep[] => {
  const fields = itemsOf(value);
  const uuid = stringOf(fields.uuid);
  if (fields.payload !== simpleStep || uuid === undefined) {
    return [];
  }
  const { actions, triggers } = itemsOf(fields.simpleStep);
  return [
    {
      actions: arrayOf(actions).map((action) => {
        const { displayCondition, feedback, payload } = itemsOf(action);
        return {
          condition: displayCondition,
          feedback: payload === "feedback" ? readFeedback(feedback) : undefined,
          uuid: stringOf(member(action, "uuid")) || undefined,
        };
      }),
      delay: readCadence(fields, "delay"),
      isPersistent: Boolean(fields.persistent),
      isRepeatable: Boolean(fields.repeatable),
      name: fields.action,
      retriggers: {
        completed: readCadence(fields, "completedRetrigger"),
        dismissed: readCadence(fields, "dismissedRetrigger"),
        in_progress: readCadence(fields, "inProgressRetrigger"),
      },
      triggers: readTriggers(triggers),
      uuid,
    },
  ];
};
/** Read the guides of a server message. Entries without an ID are left out. */
export const readGuides = (values: readonly Item[]) =>
  values.flatMap((value): Guide[] => {
    const fields = itemsOf(value);
    const uuid = stringOf(fields.uuid);
    return uuid === undefined || !isItems(value)
      ? []
      : [
          {
            name: stringOf(fields.name),
            placement: stringOf(fields.surveyPlacement) ?? "",
            primaryColor: stringOf(fields.primaryColor) || defaultColor,
            progressStyle: stringOf(fields.progressBarStyle) ?? "",
            radius: Number(fields.borderRadius ?? defaultRadius),
            source: value,
            steps: arrayOf(fields.steps).flatMap(readStep),
            uuid,
          },
        ];
  });

/** Decide once per guide whether this visitor belongs to its share of all visitors. */
export const isTargeted = (
  { source, uuid }: Guide,
  decisions: Record<string, boolean>
) => {
  if (source.isInactive) {
    return false;
  }
  if (!source.hasTargetPercent) {
    return true;
  }
  decisions[uuid] ??=
    randomBetween(0, 1) < (numericOf(source.targetPercent) ?? 0);
  return decisions[uuid];
};

const tablet = /(?:tablet|ipad|playbook|silk|kindle)|(?:android(?!.*mobile))/iu;
const mobile = /mobile|iphone|ipod|android|windows phone|blackberry/iu;
/** Test the kind of device that a trigger asks for. */
export const matchesDevice = ({ params }: CompoundTrigger) => {
  const { operator, strings } =
    params.find(({ name }) => name === "deviceType") ?? {};
  const wanted = strings?.[0]?.toLowerCase();
  if (wanted === undefined) {
    return false;
  }
  const { userAgent } = navigator;
  let device = mobile.test(userAgent) ? "mobile" : "desktop";
  if (tablet.test(userAgent)) {
    device = "tablet";
  }
  return (device === wanted) !== (operator === "IS_NOT");
};
