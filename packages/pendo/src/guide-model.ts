import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import type { Guide, Progress, SeenState, Step } from "./guide-types.js";
import { at, fieldsAt, textAt } from "./paths.js";

const states = new Set([
  "active",
  "advanced",
  "dismissed",
  "notSeen",
  "snoozed",
]);
export const isSeenState = (value: Value): value is SeenState =>
  isText(value) && states.has(value);
const progressOf = (data: Fields): Progress => ({
  destinationStepId: textOf(data.destinationStepId),
  dismissCount: numberOf(data.dismissCount),
  lastSeenAt: numberOf(data.lastSeenAt),
  seenReason: textOf(data.seenReason),
  seenState: isSeenState(data.seenState) ? data.seenState : undefined,
  snoozeEndTime: numberOf(data.snoozeEndTime),
});
/** The original names one device or lists what each device may show. */
const deviceOf = (device: Fields): Fields => {
  const type = textOf(device.type);
  if (!type) {
    return device;
  }
  return type === "all"
    ? { desktop: true, mobile: true }
    : { desktop: false, mobile: false, [type]: true };
};
export const createGuide = (data: Fields): Guide => {
  const attributes: Fields = { ...fieldsOf(data.attributes) };
  attributes.device = deviceOf(fieldsOf(attributes.device));
  const launchMethod = textOf(data.launchMethod) ?? "";
  const embed = isFields(attributes.embedConfig);
  const id = String(data.id);
  const center = fieldsAt(attributes, "resourceCenter");
  const launch = new Set(launchMethod.split("-"));
  if (embed) {
    launch.add("auto");
    attributes.overrideAutoThrottling = true;
  }
  const guide: Guide = {
    attributes,
    channel: textOf(data.channel) ?? (embed ? id : undefined),
    control: data.control === true,
    data,
    id,
    isResourceCenterHome: center.isTopLevel === true,
    isResourceCenterModule: center.isModule === true,
    isTraining: data.isTraining === true,
    isWalkthrough:
      (data.isMultiStep === true ||
        data.isTopLevel === true ||
        data.isModule === true) &&
      attributes.type !== "group",
    language: textOf(data.language),
    launch,
    launchMethod,
    name: textOf(data.name) ?? "",
    polls: listOf(data.polls).map((poll) => fieldsOf(poll)),
    steps: [],
  };
  guide.steps = listOf(data.steps)
    .map((item) => fieldsOf(item))
    .map((item, index): Step => ({
      attributes: { ...fieldsOf(item.attributes) },
      content: isFields(item.domJson) ? item.domJson : undefined,
      data: item,
      guide,
      id: String(item.id),
      index,
      isDark: false,
      isLocked: false,
      progress: progressOf(item),
      staysHidden: false,
    }));
  return guide;
};
/** A step that names a page without a rule for its address could show anywhere. */
const isComplete = ({ steps }: Guide) =>
  steps.every(({ data }) => !data.pageId || data.regexUrlRule);
/** Read the answer of the server. The highest priority comes first. */
export const readGuides = (list: Value) =>
  listOf(list)
    .map((item) => createGuide(fieldsOf(item)))
    .filter((guide) => isComplete(guide))
    .map((guide, index) => {
      const { priority } = guide.attributes;
      return {
        guide,
        priority:
          isNumber(priority) && !Number.isNaN(priority) ? priority : index,
      };
    })
    .toSorted((first, second) => second.priority - first.priority)
    .map(({ guide }) => guide);

export const isEmbedded = (guide: Guide) =>
  isFields(guide.attributes.embedConfig);
export const isAnnouncement = (guide: Guide) =>
  Boolean(guide.attributes.isAnnouncement);
export const isWhatsNew = (guide: Guide) =>
  guide.steps[0]?.data.type === "whatsnew";
export const isOnboarding = (guide: Guide) =>
  Boolean(guide.attributes.isOnboarding);

/** The node that carries the ID, the position and the size of a step. */
export const containerNodeOf = (node: Fields): Fields | undefined => {
  if (textAt(node, "props.id")?.startsWith("pendo-g-")) {
    return node;
  }
  for (const child of listOf(node.children)) {
    const found = containerNodeOf(fieldsOf(child));
    if (found) {
      return found;
    }
  }
};
export const findNode = (
  node: Fields,
  accept: (node: Fields) => boolean
): Fields | undefined => {
  if (accept(node)) {
    return node;
  }
  for (const child of listOf(node.children)) {
    const found = findNode(fieldsOf(child), accept);
    if (found) {
      return found;
    }
  }
};
export const verticalPlace = (step: Step) =>
  textAt(
    step.content && containerNodeOf(step.content),
    "props.data-vertical-alignment"
  );
export const isTooltip = (step: Step) =>
  verticalPlace(step) === "Relative to Element" ||
  [
    step.data.type,
    at(step.attributes, "calculatedType"),
    step.attributes.buildingBlockLayoutType,
    step.data.buildingBlockLayoutType,
  ].includes("tooltip");
export const pollTypes = ({ data, guide }: Step) => {
  const ids = listOf(data.pollIds);
  return ids.length > 0
    ? ids.flatMap((id) => {
        const poll = guide.polls.find((item) => item.id === id);
        const type = textAt(poll, "attributes.type");
        return type ? [type] : [];
      })
    : undefined;
};
