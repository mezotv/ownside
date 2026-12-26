import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";

import type { Engagement } from "./engagement.js";
import type { ElementRule } from "./selectors.js";

/** One step of a guide: a dialog, a tooltip or a hotspot. */
export interface GuideStep {
  fields: Fields;
  id: string;
  /** Whether this is the first popup, which can hold more buttons. */
  isFirst: boolean;
  navigation: Fields;
  rule: ElementRule;
  sequence: number;
  total: number;
  type: string;
}

const ruleOfStep = (step: Fields): ElementRule => {
  const { operator, values } = fieldsOf(step.textRule);
  const rule: ElementRule = {};
  if (step.matchCssSelector) {
    rule.selector = textOf(step.cssSelector) ?? "";
  }
  if (step.matchTextRule && operator) {
    rule.text = {
      operator: String(operator),
      value: String(listOf(values)[0] ?? ""),
    };
  }
  return rule;
};
export const stepsOf = ({ content }: Engagement): GuideStep[] => {
  const ordered = listOf(content.steps)
    .map((item) => fieldsOf(item))
    .toSorted(
      (one, other) => Number(one.sequenceNumber) - Number(other.sequenceNumber)
    );
  const first = ordered.findIndex(
    ({ type }) => type === "DIALOG" || type === "TOOLTIP"
  );
  return ordered.map((fields, index) => ({
    fields,
    id: String(fields.id),
    isFirst: index === first,
    navigation: fieldsOf(fields.navigation),
    rule: ruleOfStep(fields),
    sequence: Number(fields.sequenceNumber),
    total: ordered.length,
    type: String(fields.type),
  }));
};
/** Whether a step belongs to an element of the page. */
export const isMapped = ({ type }: GuideStep) =>
  type === "TOOLTIP" || type === "HOTSPOT";
const isLinked = (step: GuideStep) => {
  const { fields, type } = step;
  return (
    isMapped(step) ||
    (type === "DIALOG" &&
      Boolean(
        (fields.dialogViewType === "BAR" && fields.barPosition) ||
        (fields.positionHorizontal && fields.positionVertical)
      ))
  );
};
/** The first place from an index on that has a step to show. */
export const linkedFrom = (steps: readonly GuideStep[], start: number) => {
  let index = start;
  for (let step = steps[index]; step && !isLinked(step); step = steps[index]) {
    index += 1;
  }
  return index;
};
export const linkedBefore = (steps: readonly GuideStep[], start: number) => {
  let index = start;
  for (let step = steps[index]; step && !isLinked(step); step = steps[index]) {
    index -= 1;
  }
  return index;
};

const conditionsOf = ({ fields }: GuideStep) =>
  listOf(fieldsOf(fields.guideBranching).branchConditionList).map((item) =>
    fieldsOf(item)
  );
export const isBranching = (step: GuideStep) => conditionsOf(step).length > 0;
/** Where a guide goes on for one reason, or after one custom button. */
export const branchOf = (step: GuideStep, type: string, button?: string) =>
  textOf(
    conditionsOf(step).find(
      (condition) =>
        condition.type === type &&
        (button === undefined || condition.elementId === button)
    )?.nextStepId
  );

const elementTriggers = new Set([
  "ELEMENT_CLICK",
  "ELEMENT_HOVER",
  "INPUT_TEXT_COMPLETION",
]);
/** Whether something that people do with the element moves the guide on. */
export const waitsForElement = ({ navigation }: GuideStep) =>
  elementTriggers.has(String(navigation.nextStepTrigger));
/** Whether the footer has no buttons, because the element does their work. */
export const hidesButtons = (step: GuideStep) =>
  Boolean(step.navigation.useElementListener) && waitsForElement(step);
export const isLastStep = (
  steps: readonly GuideStep[],
  { fields, navigation }: GuideStep,
  next: number
) => {
  const buttons = listOf(fields.customAction).map((item) => fieldsOf(item));
  const actions = buttons.flatMap(({ actionConfigs }) =>
    listOf(actionConfigs)
      .map((item) => fieldsOf(item))
      .filter(({ actionType }) => actionType === "NAVIGATION")
      .map(({ navigationType }) => String(navigationType))
  );
  const goesOn =
    buttons.some(({ actionConfigs }) => !actionConfigs) ||
    actions.some((name) => name === "GO_TO_STEP" || name === "NEXT");
  return (
    next >= steps.length ||
    steps.length === 1 ||
    navigation.nextButtonAction === "END_GUIDE" ||
    actions.includes("END") ||
    (isPresent(navigation.showNavigation) &&
      !navigation.showNavigation &&
      !goesOn)
  );
};

const isOffered = (types: Value) =>
  Array.isArray(types)
    ? types.includes("APPLICATION")
    : String(types ?? "").includes("APPLICATION");
/** Whether PX started the guide, and not a person. */
export const isAutomatic = ({ content, fields }: Engagement) =>
  fields.activationType === "a" || isOffered(content.activationTypes);
export const canPutOff = ({ content, fields }: Engagement) =>
  (fields.activationType === "a" &&
    Boolean(fieldsOf(content.snoozeButton).enabled)) ||
  isOffered(content.activationTypes);

export interface OverlayLook {
  color: Value;
  fill: number;
  isBlocking: boolean;
  padding: number;
}
const isNumeric = (value: Value) =>
  value !== "" && !Number.isNaN(Number(value));
const isThin = ({ fields }: GuideStep) => {
  const { fill } = fieldsOf(fields.overlay);
  return isPresent(fill) && Number(fill) < 1 && !fields.showOverlay;
};
/** Whether people cannot use the page while a step shows. */
export const coversPage = ({ content }: Engagement, step: GuideStep) =>
  Boolean(fieldsOf(step.fields.overlay).modal || content.modal) &&
  !isThin(step);
/** Whether the overlay has a color, so that clicks next to it do nothing. */
export const isFilled = ({ content }: Engagement, step: GuideStep) => {
  const own = fieldsOf(step.fields.overlay);
  return own.modal
    ? Number(own.fill) > 0
    : Boolean(content.modal) && Number(content.overlayFill) > 0;
};
/** Whether the page behind a popup stays as it is when the next step shows. */
export const keepsStill = ({ content }: Engagement, step: GuideStep) => {
  const isOwn = Boolean(fieldsOf(step.fields.overlay).modal);
  const fill = isOwn ? step.fields.overlayFill : content.overlayFill;
  return (
    step.type !== "HOTSPOT" &&
    (isOwn || Boolean(content.modal)) &&
    Number(fill) > 0
  );
};
/** How the overlay of a step looks. Undefined leaves the last one as it is. */
export const overlayOf = (
  { content }: Engagement,
  step: GuideStep
): OverlayLook | undefined => {
  if (isThin(step)) {
    return undefined;
  }
  const own = fieldsOf(step.fields.overlay);
  const hasOwn = Boolean(own.modal);
  const hasPadding = hasOwn && isPresent(own.padding) && own.padding !== "";
  return {
    color: (hasOwn && own.color) || content.overlayColor,
    fill:
      Number(
        hasOwn && isPresent(own.fill) && isNumeric(own.fill)
          ? own.fill
          : content.overlayFill
      ) || 0,
    isBlocking: hasOwn && Boolean(own.blockElement) && !waitsForElement(step),
    padding: Number(hasPadding ? own.padding : content.overlayPadding) || 0,
  };
};
export const layerOf = ({ fields }: GuideStep) =>
  fields.zindex || fields.zIndex;
