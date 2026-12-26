import { fieldsOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Bus, TrackedEvent } from "./bus.js";
import { compress } from "./compress.js";
import type { Context } from "./context.js";
import type { Presence } from "./presence.js";
import type { Recorder } from "./recorder.js";
import type { Session } from "./session.js";
import type { Visitor } from "./visitor.js";

const quietTime = 2000;
const topicOf = (userId: string) => `user/${userId}/presence`;

interface VisitStart {
  page?: TrackedEvent;
  recording?: TrackedEvent;
}
/** Viewers can arrive after the visit has begun, so keep how it began. */
export const rememberStart = (bus: Bus) => {
  const start: VisitStart = {};
  bus.on("Event Tracked", (event) => {
    if (event.name === "Page Viewed") {
      start.page = event;
    } else if (event.name === "Recording Started") {
      start.recording = event;
    }
  });
  return start;
};

export interface LiveViewParts {
  presence: Presence;
  recorder: Recorder;
  session: Session;
  start: VisitStart;
  visitor: Visitor;
}

/** Show the recording to people in the dashboard while it happens. */
export const createLiveView = (
  { bus, settings }: Context,
  { presence, recorder, session, start, visitor }: LiveViewParts
) => {
  /** People who watch, with the time of their last request. */
  const viewers = new Map<string, number>();

  const send = (type: string, payload?: Value) => {
    if (viewers.size === 0) {
      return;
    }
    const packed =
      type === "tree" ? compress(JSON.stringify(payload)) : undefined;
    presence.publish(`session/${session.getSessionId()}/live`, {
      encoding: packed?.c ?? null,
      recordingId: session.get("recordingId"),
      type,
      ...(payload !== undefined && { payload: packed?.d ?? payload }),
    });
  };
  const sendTree = () => {
    const { page, recording } = start;
    const id = session.get("recordingId");
    send("tree", {
      ...recording,
      events: [],
      id,
      t: "tree",
      tree: recorder.getTree(),
      ts: settings.getCurrentServerTime(),
    });
    if (recording?.pageId) {
      send("event", { id, ...recording });
    }
    send("event", { id: page?.pageId, ...page });
  };
  const leave = (userId: string) => {
    presence.unsubscribe(topicOf(userId));
    viewers.delete(userId);
  };
  const admit = (userId: string) => {
    const known = viewers.get(userId);
    const now = Date.now();
    if (known !== undefined && now < known + quietTime) {
      send("status", { code: 409 });
      return;
    }
    viewers.set(userId, now);
    if (known === undefined) {
      presence.on(topicOf(userId), ({ state }) => {
        if (state === "disconnected") {
          leave(userId);
        }
      });
    }
    sendTree();
    send("status", { code: 200 });
  };

  bus.on("Interaction Detected", ({ payload }) =>
    send("recording-data", payload)
  );
  bus.on("Interaction Empty", () => send("recording-data"));
  bus.on("Mutation Detected", ({ payload }) => send("recording-data", payload));
  bus.on("Event Tracked", (event) => {
    if (event.name === "Recording Started") {
      sendTree();
    } else {
      send("event", event);
    }
  });
  bus.on(
    "Presence Connected",
    () => {
      presence.on(
        `visitor/${visitor.getVisitorId()}/events`,
        ({ payload, type }) => {
          const userId = textOf(fieldsOf(payload).userId);
          if (userId === undefined) {
            return;
          }
          if (type === "liveView") {
            admit(userId);
          } else if (type === "unsubscribeLiveView") {
            leave(userId);
          }
        }
      );
      presence.updatePresence("available", {
        sessionId: session.getSessionId(),
      });
    },
    { immediate: true }
  );
};
