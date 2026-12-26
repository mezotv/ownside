import type { Fields } from "@ownside/core/values";

import type { Contribution } from "./extension.js";
import { decisionsOf, eventTypes } from "./interactions.js";
import type { PropositionEvent } from "./interactions.js";
import type { Runtime } from "./runtime.js";

export interface Report {
  action?: Fields | undefined;
  events?: PropositionEvent[];
  propositions: Fields[];
  type?: PropositionEvent;
  unloading?: boolean;
  viewName?: string | undefined;
}
/** Send an event about propositions. */
export type Collect = (report: Report) => Promise<Contribution>;

export const createCollect =
  (runtime: Runtime): Collect =>
  async ({
    action,
    propositions,
    type = "display",
    events = [type],
    unloading = false,
    viewName,
  }) => {
    const event = runtime.createEvent();
    if (propositions.length > 0) {
      event.mergeXdm(decisionsOf(propositions, events, action));
    }
    event.mergeXdm({
      eventType: eventTypes[type],
      ...(viewName && { web: { webPageDetails: { viewName } } }),
    });
    event.unloading = unloading;
    return await runtime.sendEvent(event);
  };
