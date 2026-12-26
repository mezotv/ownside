import type { Engine } from "./engine.js";
import type { TriggerState } from "./replay-conditions.js";
import type { LinkedFlag } from "./replay-settings.js";
import { isFlag } from "./values.js";
import type { Properties } from "./values.js";

/** Follow a feature flag that switches recording on. */
export class FlagTrigger {
  seen = false;
  readonly #stop: (() => void) | undefined;
  readonly enabled: boolean;
  constructor(
    engine: Engine,
    linked: LinkedFlag | undefined,
    onMatch: (details: Properties) => void
  ) {
    this.enabled = linked !== undefined;
    this.#stop =
      linked &&
      engine.flags.onFeatureFlags((_names, values) => {
        const value = values[linked.flag];
        const matches =
          isFlag(value) || !linked.variant
            ? Boolean(value)
            : value === linked.variant;
        const first = matches && !this.seen;
        this.seen = matches;
        if (first) {
          onMatch({ flag: linked.flag, variant: linked.variant ?? null });
        }
      });
  }
  get state(): TriggerState {
    if (this.seen) {
      return "trigger_activated";
    }
    return this.enabled ? "trigger_pending" : "trigger_disabled";
  }
  stop() {
    this.#stop?.();
  }
}
