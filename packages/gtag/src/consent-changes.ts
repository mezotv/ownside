import { canMeasure } from "./ad-settings.js";
import type { Context } from "./context.js";

/**
 * Remember what could not be sent without consent and try again after a change.
 * An attempt returns true once it has nothing left to send.
 */
export const heldWork = (context: Context) => {
  const held = new Set<() => boolean>();
  context.consent.subscribe(() => {
    if (!canMeasure(context)) {
      return;
    }
    for (const attempt of held) {
      if (attempt()) {
        held.delete(attempt);
      }
    }
  });
  return {
    hold(attempt: () => boolean) {
      held.add(attempt);
    },
  };
};
