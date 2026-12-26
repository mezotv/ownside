import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { isNumber } from "@ownside/core/values";

import type { Address } from "./address.js";
import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import type { EventQueue, FlushOptions, QueueContext } from "./event-queue.js";
import { createEventQueue } from "./event-queue.js";
import { inOrder } from "./field-order.js";
import type { createHub } from "./hub.js";
import type { Identity } from "./identity.js";
import { isAnonymousId } from "./identity.js";
import { minute } from "./numbers.js";
import type { Topics, TrackedEvent } from "./topics.js";
import type { Tracer } from "./tracer.js";

const flushDelay = 2 * minute;
export interface EventDetails {
  event?: Event | undefined;
  eventProperties?: Fields | undefined;
  name?: string | undefined;
  /** Send it with the conversations of an AI agent. */
  agentic?: boolean;
  url?: string | undefined;
}
/** What stays the same on a page when the page starts Pendo again. */
export interface Visit {
  frameId: string;
  /** The page or the server stopped events. They can do so before Pendo starts. */
  isLocked: boolean;
  /** The number of the next event. */
  sequence: number;
}
interface EventLogOptions {
  address: Address;
  config: Config;
  consent: ConsentTiers;
  hub: Pick<ReturnType<typeof createHub<Topics>>, "on" | "trigger">;
  identity: Identity;
  queue: Omit<QueueContext, "isUnlocked">;
  tracer: Tracer;
  visit: Visit;
}

/** Describe what happened and send it in groups. */
export const createEventLog = ({
  address,
  config,
  consent,
  hub,
  identity,
  queue,
  tracer,
  visit,
}: EventLogOptions) => {
  let lastLoad: TrackedEvent | undefined;
  const context: QueueContext = { ...queue, isUnlocked: () => !visit.isLocked };
  const usual = { ...context, packsEarly: true };
  const main = createEventQueue({ ...usual, beacon: "ptm" });
  const tracked = createEventQueue({
    ...usual,
    beacon: "ptm",
    parameters: { type: "track" },
  });
  const agentic = createEventQueue({ ...usual, beacon: "agentic" });
  const queues: EventQueue[] = [main, tracked, agentic];
  const guideQueues: EventQueue[] = [];
  const clear = () => {
    for (const item of queues) {
      item.clear();
    }
    queue.unsent?.forget();
  };
  const flush = (options: FlushOptions = {}) => {
    const kept = queues.flatMap((item) => item.flush(options));
    if (kept.length > 0) {
      queue.unsent?.save(kept);
    }
  };
  let pending = false;
  const flushLater = () => {
    if (!pending) {
      pending = true;
      later(queue.signal, 0, () => {
        pending = false;
        flush();
      });
    }
  };
  const create = (
    type: string,
    props: Fields,
    { eventProperties, name, url }: EventDetails = {}
  ): TrackedEvent => {
    const event: TrackedEvent = inOrder(
      "type browser_time visitor_id account_id url props eventProperties parentTabId tabId frameId",
      {
        account_id: identity.account(),
        browser_time: Date.now(),
        ...(eventProperties && { eventProperties }),
        props,
        type,
        url: address.externalize(url),
        visitor_id: identity.ensureVisitor(),
        ...tracer.ids(),
      }
    );
    if (type === "track") {
      event.track_event_name = name;
    }
    return event;
  };
  const number = (event: TrackedEvent) => {
    event.sequence = visit.sequence;
    visit.sequence += 1;
  };
  const isExcluded = (type: string) =>
    config.flag("excludeNonGuideAnalytics") ||
    !consent.allowsIdentity() ||
    config.list("analytics.excludeEvents").includes(type) ||
    !consent.allowsEvent(type);
  hub.on("appHidden", () => flush({ hidden: true }));
  hub.on("appUnloaded", () => flush({ unload: true }));
  every(queue.signal, flushDelay, () => flush());
  return {
    /** Send another kind of event, such as those of guides, with the others. */
    addQueue(
      beacon: string,
      separateBy: Parameters<typeof createEventQueue>[0]["separateBy"]
    ) {
      const added = createEventQueue({ ...context, beacon, separateBy });
      queues.push(added);
      guideQueues.push(added);
      return added;
    },
    clear,
    collect(type: string, props: Fields, details: EventDetails = {}) {
      if (config.flag("dropAnonymous") && isAnonymousId(identity.visitor())) {
        return;
      }
      const event = create(type, props, details);
      const accepted = hub.trigger("eventCaptured", {
        event: details.event,
        tracked: event,
      });
      if (!accepted || !event.url || !isNumber(event.browser_time)) {
        return;
      }
      if (type === "load") {
        lastLoad = { ...event };
      }
      if (details.agentic ? !consent.allowsEvent(type) : isExcluded(type)) {
        return;
      }
      number(event);
      if (type === "track") {
        tracked.push(event);
      } else if (details.agentic) {
        agentic.push(event);
      } else {
        main.push(event);
      }
    },
    create,
    flush,
    flushLater,
    isUnlocked: () => !visit.isLocked,
    /** Drop what the consent of the visitor no longer allows. */
    keepAllowed() {
      if (!consent.current()) {
        return;
      }
      for (const item of queues) {
        item.keep(
          guideQueues.includes(item)
            ? consent.allowsGuideEvent
            : consent.allowsEvent
        );
      }
      queue.unsent?.forget();
    },
    lastLoad: () => lastLoad,
    /** Stop events. What waits is dropped too, also what waits for a retry. */
    lock() {
      visit.isLocked = true;
      clear();
    },
    number,
    /** Page events that wait. A later finding can still be added to them. */
    recent: () => main.events(),
    async settled() {
      await Promise.all(queues.map((item) => item.settled()));
    },
    unlock() {
      if (visit.isLocked) {
        clear();
        visit.isLocked = false;
      }
    },
  };
};
export type EventLog = ReturnType<typeof createEventLog>;
