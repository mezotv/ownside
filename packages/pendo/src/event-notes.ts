import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { PageEvents } from "./page-events.js";
import type { TrackedEvent } from "./topics.js";

/** What a listener gets when Pendo captures an event. */
export interface CapturedEvent {
  addEventProperty: (name: string, value: Value) => void;
  event?: TrackedEvent;
  getEventProperties: () => Fields;
  target: EventTarget | null;
}
const buildId = /^[a-f\d]{64}$/u;

const merge = (tracked: TrackedEvent, added: Fields) => {
  if (Object.keys(added).length > 0) {
    tracked.eventProperties = {
      ...fieldsOf(tracked.eventProperties),
      ...added,
    };
  }
};
/** Add what the page and its account say to every event. */
export const noteEvents = (
  { hub, report }: Context,
  pageEvents: PageEvents
) => {
  const ask = (
    name: string,
    target: EventTarget | null,
    event?: TrackedEvent
  ) => {
    const added: Fields = {};
    const captured: CapturedEvent = {
      addEventProperty(property, value) {
        if (isText(property) && value !== undefined) {
          added[property] = value;
        } else {
          report("Failed to add click event property");
        }
      },
      getEventProperties: () => added,
      target,
      ...(event && { event }),
    };
    pageEvents.trigger(name, captured);
    return added;
  };
  hub.on("eventCaptured", ({ event, tracked }) => {
    const target = event?.target ?? null;
    if (tracked.type === "click") {
      merge(tracked, ask("onClickCaptured", target));
    }
    merge(tracked, ask("onEventCaptured", target, tracked));
  });
};
/** Name the build of the page in every event. */
export const noteBuild = ({ config, hub }: Context) => {
  const build = config.text("buildId");
  if (build && buildId.test(build)) {
    hub.on("eventCaptured", ({ tracked }) => {
      tracked.buildId = build;
    });
  }
};
/** Name the customer of a partner in every event. */
export const noteSeller = ({ config, hub }: Context) => {
  const seller = config.value("oemAccountId");
  if (seller) {
    hub.on("eventCaptured", ({ tracked }) => {
      tracked.oem_account_id = seller;
    });
  }
};
