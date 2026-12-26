import { randomId } from "@ownside/core/crypto";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { focusTimer, longestHistory } from "./focus.js";
import { partnerSession } from "./partner-ids.js";
import type { Store } from "./store.js";

const longestPause = 1_800_000;

interface Engagement {
  segments: Fields[];
  time: number;
}
const nothing: Engagement = { segments: [], time: 0 };

const isCurrent = (session: Fields) =>
  Date.now() - Date.parse(textOf(session.lastActivity) ?? "") <= longestPause;

/** The visit, which ends after 30 minutes without an event. */
export const sessionKeeper = (
  signal: AbortSignal,
  store: Store,
  withPartners: boolean,
  isNamed: (url: string) => boolean
) => {
  let timer = focusTimer(signal);
  let current: Fields | undefined;
  let earlier = nothing;
  const save = (session: Fields) => {
    store.write("session", session, { expires: 2 * longestPause });
  };
  const load = () => {
    const saved = fieldsOf(store.read("session"));
    return isCurrent(saved) ? saved : undefined;
  };
  const engagementTime = () => earlier.time + timer.seconds();
  const engagement = () => ({
    // The history of a visit must not name the pages that the rules leave out.
    engagementSegments: [...earlier.segments, ...timer.segments()]
      .filter((segment) => isNamed(textOf(segment.location) ?? ""))
      .slice(-longestHistory),
    engagementTime: engagementTime(),
  });
  const own = () => {
    if (!current) {
      current = load();
      earlier = {
        segments: listOf(current?.engagementSegments).map(fieldsOf),
        time: numberOf(current?.engagementTime) ?? 0,
      };
    }
    if (!current || !isCurrent(current)) {
      timer.reset();
      earlier = nothing;
      const now = new Date().toISOString();
      current = {
        engagementSegments: [],
        engagementTime: 0,
        id: randomId(),
        lastActivity: now,
        startedAt: now,
      };
      save(current);
    }
    return current;
  };
  return {
    end() {
      timer.stop();
      timer = focusTimer(signal);
      store.remove("session");
      current = undefined;
      earlier = nothing;
    },
    engagementTime,
    extend() {
      const session = own();
      timer.touch();
      Object.assign(session, engagement(), {
        lastActivity: new Date().toISOString(),
      });
      save(session);
    },
    get: (): Fields => ({ ...own(), ...(withPartners && partnerSession()) }),
    /** The session if it has not ended. Never starts one. */
    peek() {
      const session = current ?? load();
      return session && isCurrent(session) ? session : undefined;
    },
    stop: () => timer.stop(),
  };
};
export type SessionKeeper = ReturnType<typeof sessionKeeper>;
