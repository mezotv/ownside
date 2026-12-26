import type { Fields } from "@ownside/core/values";

import { canMeasure, linkerEvent } from "./ad-settings.js";
import { heldWork } from "./consent-changes.js";
import type { Context } from "./context.js";
import { pageState } from "./event.js";
import type { TagEvent } from "./event.js";
import { reportVisit } from "./visit-request.js";

export interface LinkerCommand {
  container: string;
  fields: Fields;
  shared: Fields;
}

/** Keep advertising clicks for a Tag Manager container, without any account. */
export const conversionLinker = (context: Context) => {
  const held = heldWork(context);
  return ({ container, fields, shared }: LinkerCommand) => {
    const event: TagEvent = {
      at: Date.now(),
      config: {},
      container,
      fields,
      name: linkerEvent,
      origin: "config",
      page: pageState(),
      shared,
      targets: [],
    };
    const landed = reportVisit(context, event, { platform: "be" });
    if (!canMeasure(context)) {
      held.hold(() => {
        reportVisit(context, event, { granted: true, landed, platform: "be" });
        return true;
      });
    }
  };
};
