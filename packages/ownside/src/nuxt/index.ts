import { onMounted, onScopeDispose, toValue, watch } from "vue";
import type { MaybeRefOrGetter } from "vue";

import type { ConsentChoices, Runtime } from "./runtime.js";

export { createOwnsideRuntime } from "./runtime.js";
export type { ConsentChoices, Runtime } from "./runtime.js";

/** Call once during setup of the persistent root component. */
export const useOwnside = (
  runtime: Runtime,
  choices: MaybeRefOrGetter<ConsentChoices>
) => {
  onMounted(() => {
    onScopeDispose(runtime.mount());
    watch(
      () => {
        const { marketing, measurement } = toValue(choices);
        return { marketing, measurement };
      },
      (next) => runtime.consent(next),
      // Withdrawal should take effect before the next event in this tick.
      { flush: "sync", immediate: true }
    );
  });
};
