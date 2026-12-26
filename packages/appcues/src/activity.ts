import { later } from "@ownside/core/client";
import { isPresent, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { matchesAddress, withoutParameter } from "./addresses.js";
import type { ActivityEvent } from "./events.js";
import { pageViewName } from "./events.js";
import type { ActivityItem, Hub } from "./hub.js";
import { readSaved, saved } from "./keys.js";
import type { Sessions } from "./session.js";
import type { Transport } from "./transport.js";
import { automaticProperties } from "./visitor.js";

const batchWindow = 50;

interface Batch extends Required<
  Omit<ActivityItem, "groupProperties" | "isUrgent">
> {
  groupProperties: Fields | null;
}
const isPageView = ({ attributes, name }: ActivityEvent) =>
  name === pageViewName && isText(attributes.url) && attributes.url !== "";
const isCurrent = ({ attributes }: ActivityEvent) =>
  withoutParameter(String(attributes.url)) === withoutParameter(location.href);

const merge = (items: ActivityItem[]): Batch => {
  const requested = items.some(({ trigger }) => trigger);
  let viewed = false;
  let others = false;
  const events = items
    .flatMap((item) => item.events ?? [])
    .filter((event) => {
      if (!isPageView(event)) {
        others = true;
        return true;
      }
      const wanted = !viewed && isCurrent(event);
      viewed ||= wanted;
      return wanted;
    });
  const groups = items.flatMap(({ groupProperties }) => groupProperties ?? []);
  return {
    events,
    groupId:
      items.findLast(({ groupId }) => isPresent(groupId))?.groupId ?? null,
    groupProperties: groups.length > 0 ? Object.assign({}, ...groups) : null,
    properties: Object.assign({}, ...items.map((item) => item.properties)),
    trigger: viewed || (others && requested),
  };
};

/** What the content does when the visitor opens another page. */
export type PageCheck = (events: ActivityEvent[]) => Promise<void>;

/** Collect activity for a moment, then send it as one message. */
export const startActivity = (
  hub: Hub,
  sessions: Sessions,
  transport: Transport,
  checkPage: PageCheck
) => {
  const { notices, signal, site } = hub;
  let waiting: ActivityItem[] = [];
  let open: (() => void) | undefined;
  let running = new Set<AbortController>();
  let known = false;

  const prepare = async (batch: Batch, groupId: string | null) => {
    let { groupProperties, properties } = batch;
    if (batch.events.some(isPageView)) {
      const automatic = automaticProperties(site) ?? {};
      hub.mergeUser(automatic);
      properties = { ...properties, ...automatic };
      if (groupId !== null) {
        groupProperties = { ...groupProperties, _lastSeenAt: Date.now() };
      }
      if (
        !hub.state.checked ||
        !matchesAddress(hub.state.checked.url, location.href)
      ) {
        await checkPage(batch.events);
      }
    }
    return { groupProperties, properties };
  };
  const deliver = async (batch: Batch, task: AbortSignal) => {
    if (!hub.state.started) {
      await notices.checked.next();
    }
    if (signal.aborted) {
      return;
    }
    const groupId = batch.groupId ?? readSaved(saved.group);
    const prepared = await prepare(batch, groupId);
    if (task.aborted || signal.aborted) {
      return;
    }
    if (sessions.isExpired()) {
      sessions.start();
    }
    const start = sessions.pendingStart();
    const events = start ? [start, ...batch.events] : batch.events;
    const sent = await transport.send({
      events,
      groupId,
      trigger: batch.trigger,
      ...prepared,
    });
    if (signal.aborted) {
      return;
    }
    const last = events.at(-1);
    if (sent && last) {
      sessions.touch(last.timestamp);
      notices.sent.emit();
    }
    if (start) {
      sessions.settleStart(sent);
    }
  };
  const run = async (batch: Batch, task: AbortController) => {
    await deliver(batch, task.signal);
    running.delete(task);
  };
  const begin = (batch: Batch) => {
    const task = new AbortController();
    running.add(task);
    void run(batch, task);
  };
  const beginUrgent = async (item: ActivityItem) => {
    if (!known) {
      await notices.identified.next();
    }
    if (!signal.aborted) {
      begin(merge([item]));
    }
  };
  const flush = () => {
    open?.();
    open = undefined;
    if (!known || waiting.length === 0) {
      return;
    }
    const batch = merge(waiting);
    waiting = [];
    const { events, groupId, groupProperties, properties } = batch;
    if (
      events.length === 0 &&
      groupId === null &&
      Object.keys({ ...properties, ...groupProperties }).length === 0
    ) {
      return;
    }
    begin(batch);
    for (const event of events) {
      if (event.attributes._builderButtonEvent) {
        hub.announceButton(event);
      }
    }
  };
  const schedule = () => {
    if (known && waiting.length > 0) {
      open ??= later(signal, batchWindow, flush);
    }
  };

  notices.activity.on(signal, (item) => {
    if (item.isUrgent) {
      void beginUrgent(item);
      return;
    }
    waiting.push(item);
    schedule();
  });
  notices.identified.on(signal, () => {
    known = true;
    schedule();
  });
  notices.identifying.on(signal, () => {
    // Batches of the previous visitor that still wait must not be sent.
    for (const task of running) {
      task.abort();
    }
    running = new Set();
  });
  window.addEventListener("pagehide", flush, { signal });
};
