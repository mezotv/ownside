import { explain, toError } from "./data.js";
import type { Extension, Hooks } from "./extension.js";

const steps = {
  click: "onClick",
  decision: "onDecision",
  event: "onBeforeEvent",
  failure: "onRequestFailure",
  request: "onBeforeRequest",
  response: "onResponse",
  start: "onComponentsRegistered",
} as const satisfies Record<keyof Hooks, string>;

/** Say which feature failed. The original error stays the cause. */
export const blame = (error: Error, feature: string, step: string) =>
  explain(error, `[${feature}] An error occurred while executing the ${step}.`);

/**
 * Let every feature take part in a step, in the order of the features. Once
 * consent ends, the rest of them can only undo what they did.
 */
export const createHooks = (
  features: readonly Extension[],
  signal: AbortSignal
) => ({
  async run<Result>(
    step: keyof Hooks,
    call: (hooks: Hooks) => Result | Promise<Result>
  ) {
    return await Promise.all(
      features.map(async ({ hooks = {}, name }) => {
        if (step !== "failure") {
          signal.throwIfAborted();
        }
        try {
          return await call(hooks);
        } catch (error) {
          throw blame(
            toError(error instanceof Error ? error : String(error)),
            name,
            `${steps[step]} lifecycle hook`
          );
        }
      })
    );
  },
});
export type HookRunner = ReturnType<typeof createHooks>;
