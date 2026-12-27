import type { EventFields } from "./catalog.js";
import type { CheckEvent, CustomEvent } from "./types.js";

/** Declare a custom event without data. It reaches the listed measurement vendors. */
export function event(): CustomEvent<Record<never, never>, never>;
/**
 * Declare a custom event. It reaches the listed measurement vendors. `shareWith`
 * names the marketing vendors that may also get it.
 */
export function event<
  const Fields extends EventFields,
  const Shared extends string = never,
>(
  fields: Fields & CheckEvent<Fields>,
  options?: { shareWith: readonly Shared[] }
): CustomEvent<NoInfer<Fields>, NoInfer<Shared>>;
export function event(
  fields: EventFields = {},
  options?: { shareWith: readonly string[] }
) {
  return { fields, shareWith: options?.shareWith ?? [] };
}
