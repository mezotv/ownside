import { isItems, isWaiting } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Page } from "./page.js";
import type { RootLogger } from "./satellite-logger.js";
import type {
  EventRun,
  MonitorEvent,
  MonitorName,
  Outcome,
  Rule,
  RuleComponent,
  RuleEvent,
  Satellite,
} from "./satellite-types.js";
import type { SatelliteValues } from "./satellite-values.js";

export interface RuleModules {
  /** The name that messages use for a module. */
  displayName: (path: string) => string;
  /** Run a condition or an action. */
  execute: (component: RuleComponent, event: RuleEvent) => Outcome;
  eventRun: (path: string) => EventRun;
  /** The text that `$type` gets, such as "core.click". */
  type: (path: string) => string;
}
const needsSequence =
  "Rule component sequencing must be enabled on the property for this condition to function properly.";
type Reason = Item | Error;
const errorOf = (reason: Reason) => {
  if (reason instanceof Error) {
    return reason;
  }
  if (!reason) {
    return new Error(
      "The extension triggered an error, but no error information was provided."
    );
  }
  return new Error(isItems(reason) ? JSON.stringify(reason) : String(reason));
};
// SAFETY: Whatever an extension throws is described before it is used.
const caught = (error: Parameters<typeof Promise.reject>[0]) =>
  errorOf(error as Reason);
const settled = async (result: PromiseLike<Item>, logger: RootLogger) => {
  try {
    await result;
  } catch (error) {
    logger.error(caught(error).message);
  }
};
const fails = <Result>(component: RuleComponent, result: Result) =>
  Boolean(result) === Boolean(component.negate);

/** Connect the events of every rule to its conditions and actions. */
export const createRules = (
  { later, signal, track }: Page,
  logger: RootLogger,
  satellite: Satellite,
  values: SatelliteValues,
  modules: RuleModules,
  sequenced: boolean
) => {
  let warned = false;
  let ready = false;
  let queue = Promise.resolve();
  const held: (() => void)[] = [];

  const notify = (name: MonitorName, event: MonitorEvent) => {
    const { _monitors: monitors } = satellite;
    if (!monitors) {
      return;
    }
    if (!warned) {
      warned = true;
      logger.warn(
        "The _satellite._monitors API may change at any time and should only be used for debugging."
      );
    }
    for (const monitor of monitors) {
      monitor[name]?.(event);
    }
  };
  const failed = (
    kind: "action" | "condition" | "event",
    component: RuleComponent,
    rule: Rule,
    error: Error
  ) => {
    logger.error(
      `Failed to execute "${modules.displayName(component.modulePath)}" for "${rule.name}" rule. ${error.message}`
    );
    if (kind === "action") {
      notify("ruleActionFailed", { action: component, rule });
    } else if (kind === "condition") {
      notify("ruleConditionFailed", { condition: component, rule });
    }
  };
  const unmet = (condition: RuleComponent, rule: Rule) => {
    logger.log(
      `Condition "${modules.displayName(condition.modulePath)}" for rule "${rule.name}" was not met.`
    );
    notify("ruleConditionFailed", { condition, rule });
  };
  const completed = (rule: Rule) => {
    logger.log(`Rule "${rule.name}" fired.`);
    notify("ruleCompleted", { rule });
  };

  const execute = (
    kind: "action" | "condition",
    component: RuleComponent,
    rule: Rule,
    event: RuleEvent
  ) => {
    try {
      return { result: modules.execute(component, event) };
    } catch (error) {
      failed(kind, component, rule, caught(error));
    }
  };
  const runNow = (rule: Rule, event: RuleEvent) => {
    for (const condition of rule.conditions ?? []) {
      // The code of a condition or an action can end consent.
      if (signal.aborted) {
        return;
      }
      const answer = execute("condition", condition, rule, event);
      if (!answer) {
        return;
      }
      if (isWaiting(answer.result)) {
        failed("condition", condition, rule, new Error(needsSequence));
        return;
      }
      if (fails(condition, answer.result)) {
        unmet(condition, rule);
        return;
      }
    }
    for (const action of rule.actions ?? []) {
      if (signal.aborted) {
        return;
      }
      const answer = execute("action", action, rule, event);
      if (!answer) {
        return;
      }
      if (isWaiting(answer.result)) {
        track(settled(answer.result, logger));
      }
    }
    completed(rule);
  };

  /** Wait for a component, but not longer than its timeout. */
  const patiently = async (
    kind: "action" | "condition",
    component: RuleComponent,
    rule: Rule,
    event: RuleEvent
  ) => {
    const answer = execute(kind, component, rule, event);
    if (!answer || (kind === "action" && !component.delayNext)) {
      return answer;
    }
    const { promise, reject } = Promise.withResolvers<Item>();
    const timeout = component.timeout ?? 0;
    const cancel = later(timeout, () =>
      reject(
        new Error(
          `A timeout occurred because the ${kind} took longer than ${timeout / 1000} seconds to complete. `
        )
      )
    );
    try {
      return { result: await Promise.race([answer.result, promise]) };
    } catch (error) {
      failed(kind, component, rule, caught(error));
    } finally {
      cancel();
    }
  };
  const runInTurn = async (
    previous: Promise<void>,
    rule: Rule,
    event: RuleEvent
  ) => {
    await previous;
    if (signal.aborted) {
      return;
    }
    for (const condition of rule.conditions ?? []) {
      // oxlint-disable-next-line no-await-in-loop -- Sequencing means that every component waits for the one before.
      const answer = await patiently("condition", condition, rule, event);
      if (!answer || signal.aborted) {
        return;
      }
      if (fails(condition, answer.result)) {
        unmet(condition, rule);
        return;
      }
    }
    for (const action of rule.actions ?? []) {
      // oxlint-disable-next-line no-await-in-loop -- Sequencing means that every component waits for the one before.
      const answer = await patiently("action", action, rule, event);
      if (!answer || signal.aborted) {
        return;
      }
    }
    completed(rule);
  };

  const start = (rule: Rule, event: RuleEvent) => {
    if (signal.aborted) {
      return;
    }
    notify("ruleTriggered", { rule });
    if (sequenced) {
      queue = runInTurn(queue, rule, event);
      track(queue);
    } else {
      runNow(rule, event);
    }
  };
  const label = (given: Items | null | undefined, type: string, rule: Rule) => {
    const details = { $rule: { id: rule.id, name: rule.name }, $type: type };
    const event: RuleEvent =
      given && !isItems(given)
        ? Object.assign(given, details)
        : { ...given, ...details };
    if (!Object.hasOwn(event, "type")) {
      Object.defineProperty(event, "type", {
        get() {
          logger.deprecation(
            "Accessing event.type in Adobe Launch has been deprecated and will be removed soon. Please use event.$type instead."
          );
          return type;
        },
      });
    }
    return event;
  };
  const connect = (rule: Rule, component: RuleComponent) => {
    try {
      const run = modules.eventRun(component.modulePath);
      const settings = values.replaceTokens(component.settings ?? {});
      run(settings, (given) => {
        const event = label(given, modules.type(component.modulePath), rule);
        if (ready) {
          start(rule, event);
        } else {
          held.push(() => start(rule, event));
        }
      });
    } catch (error) {
      failed("event", component, rule, caught(error));
    }
  };

  return {
    /** No rule runs before all events of all rules are connected. */
    connect(rules: Rule[]) {
      const pairs = rules.flatMap((rule) =>
        (rule.events ?? []).map((component) => ({ component, rule }))
      );
      pairs.sort(
        (first, second) =>
          (first.component.ruleOrder ?? 0) - (second.component.ruleOrder ?? 0)
      );
      for (const { component, rule } of pairs) {
        connect(rule, component);
      }
      ready = true;
      for (const task of held.splice(0)) {
        task();
      }
    },
  };
};
