import { isNumber, isText } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { createHub } from "./hub.js";
import { isAnonymousId } from "./identity.js";
import { minute } from "./numbers.js";
import { randomText } from "./random.js";
import type { Store } from "./store.js";
import { readRecord } from "./store.js";
import type { Topics } from "./topics.js";

const name = "sessionId";
const defaultInactivity = 30 * minute;
interface SessionOptions {
  config: Config;
  hub: Pick<ReturnType<typeof createHub<Topics>>, "on" | "trigger">;
  store: Store;
}
/** Give events the ID of a visit, which ends after half an hour without events. */
export const watchSessions = ({ config, hub, store }: SessionOptions) => {
  const place = { suffix: config.text("identityStorageSuffix") };
  const save = (sessionId: string, timestamp: number) =>
    store.write(name, JSON.stringify({ sessionId, timestamp }), place);
  const current = () => {
    const stored = readRecord(store.read(name, place));
    if (isText(stored.sessionId)) {
      return {
        id: stored.sessionId,
        time: isNumber(stored.timestamp) ? stored.timestamp : -Infinity,
      };
    }
    const created = { id: randomText(16), time: Date.now() };
    save(created.id, created.time);
    return created;
  };
  const renew = () => {
    store.clear(name, place);
    const next = current();
    hub.trigger("sessionChanged", null);
    return next;
  };
  const stops = [
    hub.on("identify", ({ old_visitor_id: previous, visitor_id: next }) => {
      if (next !== previous && !isAnonymousId(previous)) {
        renew();
      }
    }),
    hub.on("eventCaptured", ({ tracked }) => {
      const found = current();
      const inactivity = config.number("inactivityDuration", defaultInactivity);
      const expired = tracked.browser_time - found.time > inactivity;
      const session = expired ? renew() : found;
      save(session.id, tracked.browser_time);
      tracked.sessionId = session.id;
    }),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};
