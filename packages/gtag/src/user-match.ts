import { isFields } from "@ownside/core/values";

import { findContacts } from "./contacts.js";
import type { Context } from "./context.js";
import type { TagEvent } from "./event.js";
import type { UserDataSettings } from "./settings.js";
import { foundUser, suppliedUser } from "./user-data.js";
import type { KnownUser } from "./user-data.js";
import { readFields } from "./user-fields.js";

export const suppliedData = ({
  config,
  fields,
  shared,
}: Pick<TagEvent, "config" | "fields" | "shared">) =>
  [fields, config, shared]
    .map((source) => source.user_data)
    .find((data) => data !== undefined);

/**
 * Collect what is known about the visitor. What the page supplies comes first, then
 * the places that the account names, then the page itself. Null turns it off.
 */
export const knownUser = (
  { layer }: Context,
  event: TagEvent,
  { automatic, fields }: UserDataSettings
): KnownUser | undefined => {
  // Null on an event turns off what an earlier command has set.
  const supplied = suppliedData(event);
  if (supplied === null) {
    return;
  }
  if (isFields(supplied)) {
    return suppliedUser(supplied);
  }
  const chosen = fields && readFields(fields, layer);
  if (chosen) {
    return suppliedUser(chosen);
  }
  return automatic && foundUser(findContacts(automatic));
};
