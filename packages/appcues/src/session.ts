import { fieldsOf, numberOf, parseFields, textOf } from "@ownside/core/values";

import { activity, pageEvent, toActivity } from "./events.js";
import type { Hub, Session } from "./hub.js";
import { readSaved, saved, writeSaved } from "./keys.js";

/** Keep the session, and the start event until Appcues has it. */
export const createSessions = (hub: Hub) => {
  let sending: string | undefined;
  const save = (session: Session) => {
    hub.state.session = session;
    writeSaved(saved.session, JSON.stringify(session));
    hub.notices.session.emit();
  };
  const start = () => {
    const timestamp = Date.now();
    const session: Session = {
      duration: (hub.site.page().sessionDuration ?? 30) * 60_000,
      id: crypto.randomUUID(),
      timestamp,
    };
    save(session);
    const event = toActivity(
      pageEvent("session_started", { sessionId: session.id, timestamp })
    );
    writeSaved(
      saved.sessionStart,
      JSON.stringify({ event, sessionId: session.id })
    );
  };
  const isExpired = () => {
    const { session } = hub.state;
    return (
      !session ||
      Date.now() - session.duration >
        (session.lastEventTimestamp ?? session.timestamp)
    );
  };
  return {
    isExpired,
    /** Continue the stored session, or start one. */
    open() {
      const stored = parseFields(readSaved(saved.session));
      const id = textOf(stored?.id);
      const timestamp = numberOf(stored?.timestamp);
      if (!id || !timestamp || id.includes("NaN")) {
        start();
        return;
      }
      const last = numberOf(stored?.lastEventTimestamp);
      const duration = numberOf(stored?.duration) ?? Number.NaN;
      save({
        duration,
        id,
        timestamp,
        ...(last ? { lastEventTimestamp: last } : null),
      });
    },
    /** Take the start event. Only one message may carry it at a time. */
    pendingStart() {
      const stored = parseFields(readSaved(saved.sessionStart));
      const id = textOf(stored?.sessionId);
      if (!stored?.event || sending || id !== hub.sessionId()) {
        return;
      }
      sending = id;
      const { attributes, name, timestamp } = fieldsOf(stored.event);
      return activity(String(name), fieldsOf(attributes), numberOf(timestamp));
    },
    settleStart(delivered: boolean) {
      if (delivered) {
        writeSaved(saved.sessionStart, null);
      }
      sending = undefined;
    },
    start,
    touch(lastEventTimestamp: number) {
      if (hub.state.session) {
        save({ ...hub.state.session, lastEventTimestamp });
      }
    },
  };
};
export type Sessions = ReturnType<typeof createSessions>;
