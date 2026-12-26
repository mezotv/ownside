import { encodeFlags } from "./encoding.js";
import type { TagEvent } from "./event.js";
import { usageFlags } from "./names.js";

/** The settings that a hit reports as used, as packed flags. */
export const usageOf = (
  { config, fields, shared }: Pick<TagEvent, "config" | "fields" | "shared">,
  added: readonly number[] = []
) => {
  const flags = [
    ...usageFlags(Object.keys({ ...shared, ...config, ...fields })),
    ...added,
  ];
  return flags.length > 0 ? encodeFlags(flags) : undefined;
};
