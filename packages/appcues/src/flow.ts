import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { given, pageEvent } from "./events.js";
import type { PageEvent } from "./events.js";

/** A page of a modal, one hotspot of a group or one question of a survey. */
export interface FlowChild {
  data: Fields;
  html: string;
  id: string;
}
export interface FlowStep {
  attributes: Fields;
  children: FlowChild[];
  id: string;
  index: number;
  parameters: Fields;
  type: string;
}
export interface Flow {
  data: Fields;
  format: number;
  id: string;
  steps: FlowStep[];
}
/** The campaign that content belongs to. */
export interface References {
  campaignId?: Value;
  tacticId?: Value;
}

const readChild = (value: Value): FlowChild => {
  const data = fieldsOf(value);
  return { data, html: textOf(data.html) ?? "", id: String(data.id) };
};
const readStep = (value: Value, index: number): FlowStep => {
  const data = fieldsOf(value);
  const attributes = fieldsOf(data.attributes);
  const children =
    attributes.children ||
    attributes.steps ||
    attributes.hotspots ||
    attributes.annotations;
  return {
    attributes,
    children: listOf(children).map(readChild),
    id: String(data.id),
    index,
    parameters: { ...fieldsOf(attributes.params) },
    type: String(data.type),
  };
};

export const isRedirect = (step?: FlowStep) =>
  step?.type === "action" && step.attributes.action_type === "redirect";
/** A step that only waits until the visitor reaches a page. */
export const isWaiting = (step?: FlowStep) =>
  step?.type === "action" && step.attributes.action_type === "wait-for-page";
export const isAction = (step: FlowStep) => step.type === "action";
export const isHotspots = (step?: FlowStep) => step?.type === "hotspot-group";
export const isSequential = (step: FlowStep) =>
  Boolean(step.attributes.sequential);
export const isSurvey = (step: FlowStep) => step.type === "satisfaction-survey";

/** The last tip of a tour can wait for a click that itself opens a page. */
export const waitsForClick = (step: FlowStep, child?: FlowChild) =>
  isHotspots(step) &&
  isSequential(step) &&
  fieldsOf(fieldsOf(child?.data.ui_conditions).next).type ===
    "WAIT_FOR_MOUSE_EVENT";

export const readFlow = (data: Fields, references?: References): Flow => {
  const parts = Object.values(fieldsOf(fieldsOf(data.attributes).steps))
    .map(fieldsOf)
    .toSorted((first, second) => Number(first.index) - Number(second.index));
  const steps =
    data.type === "journey"
      ? parts.map(({ step }, index) => readStep(step, index))
      : [readStep(data, 0)];
  for (const [index, step] of steps.entries()) {
    const next = steps[index + 1];
    if (
      next &&
      isRedirect(next) &&
      waitsForClick(step, step.children.at(-1)) &&
      next.parameters.initiated_by_user === undefined
    ) {
      next.parameters.initiated_by_user = true;
    }
  }
  return {
    data: references
      ? {
          ...data,
          campaign_id: references.campaignId ?? null,
          tactic_id: references.tacticId ?? null,
        }
      : data,
    format: numberOf(data.format_version) ?? 1,
    id: String(data.id),
    steps,
  };
};
export const referencesOf = ({ data }: Flow): References => ({
  campaignId: data.campaign_id ?? null,
  tacticId: data.tactic_id ?? null,
});

/** The events of one flow in one session. */
export const flowEvents = (flow: Flow, sessionId: string | undefined) => {
  const { data } = flow;
  const context = fieldsOf(data.context);
  const describe = (): Fields => ({
    flowId: data.id,
    flowName: data.name,
    flowType: data.type,
    flowVersion: data.version_id,
    ...(data.workflow_id ? { workflowId: data.workflow_id } : null),
    ...(data.workflow_task_id
      ? { workflowTaskId: data.workflow_task_id }
      : null),
    ...given({ campaignId: data.campaign_id, tacticId: data.tactic_id }),
    localeId: context.locale_id,
    localeName: context.locale_name,
    sessionId,
    timestamp: Date.now(),
  });
  const describeStep = (step: FlowStep): Fields => ({
    ...describe(),
    stepId: step.id,
    stepNumber: step.index,
    stepType: step.type,
  });
  return {
    child: (
      id: string,
      step: FlowStep,
      stepChildId: string | undefined,
      extra: Fields = {}
    ): PageEvent =>
      pageEvent(id, {
        ...describeStep(step),
        stepChildId,
        stepChildNumber: step.children.findIndex(
          (child) => child.id === stepChildId
        ),
        ...extra,
      }),
    flow: (id: string, extra: Fields = {}, name?: string): PageEvent =>
      pageEvent(id, { ...describe(), ...extra }, name),
    step: (id: string, step: FlowStep, extra: Fields = {}): PageEvent =>
      pageEvent(id, { ...describeStep(step), ...extra }),
  };
};
export type FlowEvents = ReturnType<typeof flowEvents>;

export const isGiven = (value: Value) => isPresent(value) && value !== "";
