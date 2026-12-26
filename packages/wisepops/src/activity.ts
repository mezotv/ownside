import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Network } from "./network.js";
import { pagePath, pagePosition, productId } from "./page.js";
import type { ClickContext, Pageview } from "./page.js";
import { activity, loaderVersion } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { Visitor, Visitors } from "./visitor.js";

export const activityTypes = [
  "PAGEVIEW",
  "EXPOSURE",
  "IMPRESSION",
  "ENGAGEMENT",
  "CONVERSION",
  "INTERACTION",
] as const;
export type ActivityType = (typeof activityTypes)[number];
export interface Activity {
  /** The page of an event that happened earlier. */
  context?: ClickContext;
  payload?: Fields;
  type: ActivityType;
}
const idleAfter = 1_800_000;

interface Parts {
  logger: Logger;
  network: Network;
  pageview: Pageview;
  site: WisepopsSite;
  visitor: Visitors;
}

/** Report what a visitor sees and does. */
export const createActivity = ({
  logger,
  network,
  pageview,
  site,
  visitor,
}: Parts) => {
  let last = Date.now();
  const url = `${activity}?v=${loaderVersion}&site=${site.siteId}&source=loader`;
  const envelope = (
    { audienceIds, id, landingUrl, referrer, releases, sessionId }: Visitor,
    { context, payload = {}, type }: Activity
  ): Fields =>
    compact({
      audienceIds: type === "PAGEVIEW" ? audienceIds : undefined,
      landingURL: encodeURI(landingUrl ?? ""),
      page: pagePath(),
      pageReferrer: encodeURI(document.referrer),
      pageviewId: context ? undefined : pageview.id(),
      payload: JSON.stringify({ ...payload, releases }),
      sessionId,
      sessionReferrer: encodeURI(referrer ?? document.referrer),
      type,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      url: encodeURI(location.href),
      visitorId: id,
      ...pagePosition(),
      ...context,
      productId: (context ? context.productId : productId()) ?? undefined,
    });
  const post = (events: Fields[], keepalive: boolean) =>
    network.fetch(url, {
      body: JSON.stringify(events),
      cache: "no-store",
      credentials: "omit",
      headers: { "Content-Type": "application/json", source: "loader" },
      keepalive,
      method: "POST",
      mode: "cors",
      redirect: "error",
    });
  const send = async (known: Visitor, entry: Activity) => {
    last = Date.now();
    try {
      await post([envelope(known, entry)], true);
    } catch {
      logger.log("warn", "Failed to dispatch activity event");
    }
  };
  const sendLater = async (entry: Activity) =>
    send(await visitor.ready(), entry);
  return {
    /** Nothing happened for half an hour. */
    idle: () => Date.now() - last > idleAfter,
    /** Send several events together. Rejects when the service refuses them. */
    async sendAll(entries: Activity[]) {
      const known = await visitor.ready();
      const response = await post(
        entries.map((entry) => envelope(known, entry)),
        false
      );
      if (!response.ok) {
        throw new Error(`Activity batch failed with ${response.status}`);
      }
    },
    /** Send one event, or keep it until the visitor is known. */
    track(type: ActivityType, payload?: Fields, context?: ClickContext) {
      const entry: Activity = {
        type,
        ...(payload && { payload }),
        ...(context && { context }),
      };
      const known = visitor.current();
      if (known) {
        send(known, entry);
      } else {
        sendLater(entry);
      }
    },
  };
};
export type ActivityLog = ReturnType<typeof createActivity>;
