import type { RecordedEvent } from "./encoder.js";
import { arrayOf, itemsOf, member, numericOf, stringOf } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Settings } from "./options.js";
import type { MessageName } from "./schema.js";
import type { ScrollPosition } from "./scroll.js";
import type { SessionInfo } from "./session.js";
import type { Sink } from "./sink.js";

const minute = 60_000;
const counted = new Set<MessageName>([
  "browser.InputChangeEvent",
  "browser.InputEvent",
  "browser.NavigationEvent",
]);

interface PendingPage {
  activityCount: number;
  href: string;
  seqID: number;
}
interface ActivityOptions {
  info: SessionInfo;
  /** The time at which the page began to load. */
  navigationStart: () => number;
  onNavigation: (time: number) => void;
  settings: Settings;
  sink: Sink;
  userID: () => string | undefined;
}

/** Summarize what the visitor does: actions, active time per page and scroll depth. */
export const createActivity = ({
  info,
  navigationStart,
  onNavigation,
  settings,
  sink,
  userID,
}: ActivityOptions) => {
  let eventCount = 0;
  let pageCounts: Record<string, number> = {};
  let scrolls: Record<string, Items> = {};
  let pending: PendingPage | undefined;
  let lastBuffer = info.startTime;
  let currentUrl: string | undefined;
  let hasNavigated = false;
  let lastNavigation: number | undefined;
  let hasCompleted = false;
  /** Pages with a changed address are left out, because it is not known what to call them. */
  const plainUrl = () =>
    currentUrl !== undefined && sink.sanitizeUrl(currentUrl) === currentUrl
      ? currentUrl
      : undefined;
  return {
    /** Record that a navigation inside the page has finished. */
    completeNavigation(time: number) {
      const url = sink.sanitizeUrl(location.href);
      const warn = (message: string) => {
        sink.log("warn", `LogRocket: navigationComplete() ${message}`);
        return null;
      };
      sink.add(
        "metrics.Metric",
        () => {
          if (lastNavigation === undefined) {
            return null;
          }
          if (hasCompleted) {
            return warn("already ran for this navigation");
          }
          if (time < lastNavigation) {
            return warn("skipped negative load time");
          }
          hasCompleted = true;
          return {
            extra: { url },
            measurements: [
              { timestamp: time, value: Math.round(time - lastNavigation) },
            ],
            metricType: "navigationComplete",
          };
        },
        { time }
      );
    },
    currentUrl: () => currentUrl,
    /** Count a period of activity for the page that is open. */
    note() {
      if (pending) {
        pending.activityCount += 1;
        return;
      }
      const url = plainUrl();
      if (url !== undefined) {
        pageCounts[url] = (pageCounts[url] ?? 0) + 1;
      }
    },
    noteScroll({ nodePath, top }: ScrollPosition) {
      const href = plainUrl();
      if (href === undefined) {
        return;
      }
      const key = JSON.stringify([href, nodePath]);
      const entry = scrolls[key] ?? {
        href,
        maxScroll: 0,
        nodePath: nodePath.map((step) => ({ ...step })),
      };
      entry.maxScroll = Math.max(numericOf(entry.maxScroll) ?? 0, top);
      scrolls[key] = entry;
    },
    observe({ data, seqID, time, type }: RecordedEvent, addedAt: number) {
      if (type === "browser.NavigationEvent") {
        const href = stringOf(data.href) ?? "";
        pending = { activityCount: 0, href, seqID };
        currentUrl = href;
        if (hasNavigated) {
          lastNavigation = time;
          hasCompleted = false;
          onNavigation(addedAt);
        } else {
          lastNavigation = navigationStart();
        }
        hasNavigated = true;
      }
      if (counted.has(type) || data.eventType === "CLICK") {
        eventCount += 1;
      }
    },
    /** The server knows the page now, so its activity can be reported. */
    onDelivered() {
      if (pending && pending.seqID <= info.sentSeqID) {
        currentUrl = pending.href;
        pageCounts[currentUrl] = pending.activityCount;
        pending = undefined;
      }
    },
    reset() {
      lastBuffer = info.startTime;
      eventCount = 0;
      pageCounts = {};
      pending = undefined;
      scrolls = {};
    },
    restore(session: Item, page: Item) {
      eventCount = numericOf(member(session, "eventCount")) ?? 0;
      const stored = itemsOf(member(session, "pendingHrefActivity"));
      const href = stringOf(stored.href);
      const seqID = numericOf(stored.seqID);
      pending =
        href === undefined || seqID === undefined
          ? undefined
          : {
              activityCount: numericOf(stored.activityCount) ?? 0,
              href,
              seqID,
            };
      for (const [url, count] of Object.entries(
        itemsOf(member(page, "hrefActivityCounts"))
      )) {
        pageCounts[url] = numericOf(count) ?? 0;
      }
      for (const [key, entry] of Object.entries(
        itemsOf(member(page, "scrollableNodes"))
      )) {
        const { maxScroll, nodePath } = itemsOf(entry);
        scrolls[key] = {
          href: itemsOf(entry).href,
          maxScroll,
          nodePath: arrayOf(nodePath),
        };
      }
    },
    /** Send the summary, more often at the start of a session. */
    send(time: number) {
      const elapsed = info.startTime ? time - info.startTime : 0;
      const interval =
        elapsed < minute
          ? settings.initialBufferTimeout
          : settings.bufferTimeout;
      if (time - lastBuffer <= interval) {
        return;
      }
      const summary = {
        eventCount,
        hrefActivityCounts: pageCounts,
        scrollableNodes: Object.values(scrolls),
        userID: userID(),
      };
      sink.add("Buffer", () => ({ ...summary }));
      eventCount = 0;
      pageCounts = {};
      scrolls = {};
      lastBuffer = time;
    },
    store: () => ({
      page: { hrefActivityCounts: pageCounts, scrollableNodes: scrolls },
      session: {
        eventCount,
        pendingHrefActivity: pending ? { ...pending } : null,
      },
    }),
  };
};
export type Activity = ReturnType<typeof createActivity>;
