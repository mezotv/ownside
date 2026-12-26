import { fieldsOf, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Audiences } from "./audiences.js";
import { checkCondition } from "./conditions.js";
import { lower, matches } from "./matchers.js";
import type { Runtime } from "./runtime.js";
import type { Rule } from "./site.js";

const evaluatorTimeout = 4000;
const expired = Symbol("expired");

/** Give up on work that takes longer than an evaluator may. */
export const withinLimit = async (
  work: Value | Promise<Value>
): Promise<Value> => {
  const limit = Promise.withResolvers<typeof expired>();
  const timer = setTimeout(() => limit.resolve(expired), evaluatorTimeout);
  const result = await Promise.race([work, limit.promise]);
  clearTimeout(timer);
  if (result === expired) {
    throw new Error("The evaluator did not answer in time.");
  }
  return result;
};

/** Check the targeting rules of campaigns. */
export const createRules = (runtime: Runtime, audiences: Audiences) => {
  const { hooks } = runtime;
  const evaluate = async ({
    id,
    jsCode,
    selectMethod,
    selectParameter,
  }: Fields) => {
    if (!hooks.evaluate) {
      return false;
    }
    try {
      const value = await withinLimit(
        hooks.evaluate({ code: String(jsCode ?? ""), id: String(id) })
      );
      return matches(selectMethod, lower(value), selectParameter);
    } catch (error) {
      hooks.onError?.(`evaluator ${String(id)}`, String(error));
      return false;
    }
  };
  const passesPlain = (type: string, condition: Fields, campaign?: number) => {
    if (type === "_Audience" || type === "Audience") {
      return audiences.includes(condition);
    }
    return type.startsWith("_")
      ? checkCondition(type, condition, runtime, campaign)
      : audiences.countsPass(type, condition);
  };
  const passesOne = (type: string, condition: Fields, campaign?: number) =>
    type === "_Evaluator" || type === "_Async_Evaluator"
      ? evaluate(condition)
      : passesPlain(type, condition, campaign);
  const passesGroup = async (group: Fields, campaign?: number) => {
    const results = await Promise.all(
      listOf(group.conds)
        .map((condition) => fieldsOf(condition))
        .filter(({ id }) => id !== undefined)
        .map((condition) =>
          passesOne(String(group.condType), condition, campaign)
        )
    );
    return results.includes(true);
  };

  /** Check a rule at once. Evaluators may need time, so they do not pass. */
  const passesNow = (groups: Value, campaign: number) =>
    listOf(groups)
      .map((group) => fieldsOf(group))
      .filter(({ conds, condType }) => condType !== undefined && conds)
      .every(({ conds, condType }) =>
        listOf(conds)
          .map((condition) => fieldsOf(condition))
          .some(
            (condition) =>
              condition.id !== undefined &&
              !String(condType).endsWith("Evaluator") &&
              passesPlain(String(condType), condition, campaign)
          )
      );
  /** Every group needs one condition that passes. */
  const passes = async (groups: Value, campaign?: number) => {
    const results = await Promise.all(
      listOf(groups)
        .map((group) => fieldsOf(group))
        .filter(({ conds, condType }) => condType !== undefined && conds)
        .map((group) => passesGroup(group, campaign))
    );
    return !results.includes(false);
  };
  return {
    /** Check one condition. Evaluators need time, so they do not pass. */
    checkNow: (type: string, condition: Fields) =>
      !type.endsWith("Evaluator") && passesPlain(type, condition),
    checkOne: passesOne,
    /** The rules of a campaign that match, in their own order. */
    async matching(rules: Rule[], campaign: number) {
      const results = await Promise.all(
        rules.map(({ ruleDisjs }) => passes(ruleDisjs, campaign))
      );
      return rules.filter((_rule, index) => results[index]);
    },
    passes,
    /** Whether any list of a multi-touch campaign's own rules matches. */
    async passesAny(lists: Value[], campaign: number) {
      const results = await Promise.all(
        lists.map((groups) => passes(groups, campaign))
      );
      return !lists.length || results.includes(true);
    },
    passesNow,
  };
};
export type Rules = ReturnType<typeof createRules>;
