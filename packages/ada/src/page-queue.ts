import { isCallable } from "@ownside/core/callable";
import { isFields, isNumber, isText, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { isMethod } from "./embed.js";
import type { AdaEmbed } from "./embed.js";

/** A call that the page made before the chat was there. */
export interface QueuedAction {
  arguments: Value[];
  id: number | string;
  method: string;
}

type Check = (value: Value) => boolean;
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const callback: Check = (value) => isCallable(value);
const record: Check = (value) => isFields(value);
const themes = new Set<Value>(["auto", "dark", "light"]);
const text: Check = (value) => isText(value);
const count: Check = (value) => isNumber(value);

/** What each method accepts, by position. */
const signatures: Partial<Record<keyof AdaEmbed, Check[]>> = {
  createProactive: [text, optional(count), optional(text)],
  evaluateCampaignConditions: [optional(record)],
  reset: [optional(record)],
  selectQuickReply: [
    (value) => isText(value) && value.trim() !== "",
    (value) => isNumber(value) && Number.isInteger(value) && value >= 0,
  ],
  sendMessage: [text],
  setComposerText: [text],
  setDelegate: [(value) => value === null || optional(record)(value)],
  setDeviceToken: [text],
  setLanguage: [text, optional(record)],
  setMetaFields: [record],
  setPageUrl: [text],
  setSensitiveMetaFields: [record],
  setTestModeBanner: [(value) => value === null || isText(value)],
  setTheme: [(value) => themes.has(value)],
  start: [optional(record)],
  subscribeAll: [callback],
  subscribeEvent: [text, callback],
  trackEvent: [text, optional(count), optional(record)],
  triggerAnswer: [text],
  triggerCampaign: [text, optional(record)],
  triggerGreeting: [optional(text)],
  triggerPlaybook: [text, optional(record)],
  triggerProactive: [
    (value) => isText(value) || (isFields(value) && isText(value.messageKey)),
    optional(record),
  ],
  unsubscribeEvent: [count],
};

type Result = Awaited<ReturnType<AdaEmbed[keyof AdaEmbed]>> | null;

const settle = (
  outcome: "reject" | "resolve",
  id: QueuedAction["id"],
  detail: Result | string | undefined
) =>
  window.dispatchEvent(
    new CustomEvent(`__ada-embed-action-${outcome}-${id}`, { detail })
  );

const run = async (embed: AdaEmbed, action: QueuedAction) => {
  const { method } = action;
  if (!isMethod(embed, method)) {
    throw new Error(`Unknown queued embed-loader action "${method}"`);
  }
  if (!Array.isArray(action.arguments)) {
    throw new TypeError(
      `Malformed arguments for queued embed-loader action "${method}"`
    );
  }
  const checks = signatures[method] ?? [];
  const given = action.arguments.slice(0, checks.length);
  if (!checks.every((check, index) => check(given[index]))) {
    throw new TypeError(
      `Invalid arguments for queued embed-loader action "${method}"`
    );
  }
  // SAFETY: the checks compared every argument with what the method accepts.
  const call = embed[method] as (...values: Value[]) => Promise<Result>;
  return await call(...given);
};

/** Follow the calls that Ada's loader kept, in their order. */
export const drainQueue = async (
  embed: AdaEmbed,
  queue: readonly QueuedAction[]
) => {
  for (const action of queue) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- The page expects its calls in order.
      settle("resolve", action.id, await run(embed, action));
    } catch (error) {
      const message = error instanceof Error ? error.message : undefined;
      settle("reject", action.id, message ?? textOf(String(error)));
    }
  }
};
