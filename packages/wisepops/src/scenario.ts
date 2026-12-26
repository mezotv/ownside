import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Experiment, Recommendations } from "./page-data.js";
import { campaignTypes } from "./session.js";
import type { CampaignId, CampaignType } from "./session.js";

/** What makes a campaign appear. */
export interface Trigger extends Fields {
  aiTriggers?: string[];
  alwaysDisplay?: boolean;
  /** The end of the link address that opens the campaign. */
  clickAnchor?: string;
  /** Seconds after arrival. */
  delay?: number;
  exitBackButton?: boolean;
  exitScrollup?: boolean;
  /** The ID of the element that opens the campaign. */
  hoverElement?: string;
  /** Load the campaign only when the trigger fires. */
  lazy?: boolean;
  scrollPercent?: number;
  type: string;
}
/** Why the service did or did not choose a campaign, for the debug panel. */
export interface MatchResult {
  diag: { name: string; result: boolean }[] | null;
  result: boolean;
}
/** A campaign that the service chose for this visitor. */
export interface Scenario {
  campaignId?: CampaignId;
  experiment?: Experiment;
  hash?: string;
  id: CampaignId;
  isControl: boolean;
  match: MatchResult;
  priority: number;
  recommendations?: Record<string, Recommendations>;
  /** The element that an embedded campaign needs. */
  selector?: string;
  sessionDisplayLimit?: number;
  showTab?: string;
  triggers: Trigger[];
  type: CampaignType;
  version: string;
  wisebrainId?: string;
}
export interface ScenarioAnswer {
  captchaKey?: string;
  channel: string | null;
  device?: string;
  hashPath: string;
  ip?: string;
  location?: Fields;
  message?: string;
  scenarios: Scenario[];
  status?: string;
}
const usualPriority = 2;

const idOf = (value: Value) =>
  isNumber(value) || isText(value) ? value : undefined;
const triggerIn = (value: Value): Trigger[] => {
  const fields = fieldsOf(value);
  const { aiTriggers, delay, scrollPercent, type } = fields;
  if (!isText(type)) {
    return [];
  }
  const trigger: Trigger = { type };
  for (const key of ["clickAnchor", "hoverElement"] as const) {
    const text = textOf(fields[key]);
    if (text !== undefined) {
      trigger[key] = text;
    }
  }
  for (const key of [
    "alwaysDisplay",
    "exitBackButton",
    "exitScrollup",
    "lazy",
  ] as const) {
    const flag = fields[key];
    if (isFlag(flag)) {
      trigger[key] = flag;
    }
  }
  if (Number(delay)) {
    trigger.delay = Number(delay);
  }
  if (Number(scrollPercent)) {
    trigger.scrollPercent = Number(scrollPercent);
  }
  if (Array.isArray(aiTriggers)) {
    trigger.aiTriggers = aiTriggers.filter(isText);
  }
  return [trigger];
};
const matchIn = (value: Value): MatchResult => {
  const { diag, result } = fieldsOf(value);
  return {
    diag: isFields(diag)
      ? listOf(diag.children)
          .filter(isFields)
          .map((child) => ({
            name: String(child.name),
            result: child.result === true,
          }))
      : null,
    result: Boolean(result),
  };
};
const experimentIn = (
  value: Value,
  campaignId: CampaignId | undefined
): Experiment | undefined =>
  isFields(value) && campaignId !== undefined
    ? {
        campaignId,
        campaignName: String(value.campaignName),
        variationId: numberOf(value.variationId) ?? 0,
        variationLabel: String(value.variationLabel),
      }
    : undefined;
const blocksIn = (value: Value): Record<string, Recommendations> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([block, entry]) => {
      const { model, products } = fieldsOf(entry);
      return [
        block,
        {
          products: listOf(products).filter(isFields),
          ...(isText(model) ? { model } : undefined),
        },
      ];
    })
  );
const scenarioIn = (value: Value): Scenario[] => {
  const fields = fieldsOf(value);
  const id = idOf(fields.id);
  const type = campaignTypes.find((known) => known === fields.type);
  if (id === undefined || !type) {
    return [];
  }
  const campaignId = idOf(fields.campaignId);
  const scenario: Scenario = {
    id,
    isControl: Boolean(fields.is_control),
    match: matchIn(fields.match_result),
    priority: numberOf(fields.priority) ?? usualPriority,
    triggers: listOf(fields.triggers).flatMap(triggerIn),
    type,
    version: String(fields.v),
  };
  for (const key of ["hash", "selector", "showTab", "wisebrainId"] as const) {
    const text = textOf(fields[key]);
    if (text) {
      scenario[key] = text;
    }
  }
  const experiment = experimentIn(fields.experiment, campaignId);
  const limit = numberOf(fields.sessionDisplayLimit);
  return [
    Object.assign(
      scenario,
      campaignId === undefined ? undefined : { campaignId },
      experiment && { experiment },
      fields.recommendations
        ? { recommendations: blocksIn(fields.recommendations) }
        : undefined,
      limit === undefined ? undefined : { sessionDisplayLimit: limit }
    ),
  ];
};
export const answerIn = (fields: Fields): ScenarioAnswer => {
  const answer: ScenarioAnswer = {
    channel: textOf(fields.traffic_channel) ?? null,
    hashPath: textOf(fields.hashPath) ?? "",
    scenarios: listOf(fields.popups).flatMap(scenarioIn),
  };
  const texts = {
    captchaKey: textOf(fields.recaptcha_site_key),
    device: textOf(fields.device),
    ip: textOf(fields.ip),
    message: textOf(fields.message),
    status: textOf(fields.status),
  };
  Object.assign(
    answer,
    Object.fromEntries(
      Object.entries(texts).filter(([, value]) => value !== undefined)
    )
  );
  if (isFields(fields.location)) {
    answer.location = fields.location;
  }
  return answer;
};

/** A click trigger that ignores every display limit. */
export const isPersistent = ({ alwaysDisplay, type }: Trigger) =>
  type === "click" && alwaysDisplay === true;
/** A campaign that only opens after a click does not occupy a slot. */
export const slotWeight = ({ triggers }: Scenario) =>
  triggers.length === 1 && triggers[0]?.type === "click" ? 0 : 1;

const shuffle = <Item>(items: Item[]) =>
  items
    .map((item) => ({ item, order: Math.random() }))
    .toSorted((left, right) => left.order - right.order)
    .map(({ item }) => item);
/** Highest priority first, in random order within one priority. */
export const byPriority = (scenarios: Scenario[]) =>
  [...Map.groupBy(scenarios, ({ priority }) => priority)]
    .toSorted(([left], [right]) => right - left)
    .flatMap(([, group]) => shuffle(group));
