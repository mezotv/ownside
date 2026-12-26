import { every, pendingWork } from "@ownside/core/client";

import { visitorEvents } from "./events.js";
import type { ListedEvents, SingleEvents } from "./events.js";
import { createFrames } from "./frames.js";
import { postFrame } from "./http.js";
import type { Sessions } from "./session.js";
import type { Site } from "./settings.js";
import { createSocket } from "./socket.js";
import type { Socket } from "./socket.js";

const flushInterval = 1000;
const idleLimit = 30 * 60 * 1000;
const largestMessage = 10 * 1024 * 1024;
const protocolVersion = 7;

/** Hotjar reports sizes in megabytes with two decimals. */
export const megabytes = (length: number) => (length / 1_048_576).toFixed(2);

export interface StreamOptions {
  /** Whether to end the session with the next flush, as ?hjEndSignal=1 asks. */
  endSession: boolean;
  hosts: { events: string; socket: string };
  /** The visitor came back after the session had ended. Begin a new one. */
  onReturn: () => void;
  sessions: Sessions;
  site: Site;
  viewportId: string;
  visitorId: () => string | undefined;
}

/** Send the recording, over a socket or with one request for each frame. */
export const createStream = (
  signal: AbortSignal,
  {
    endSession,
    hosts,
    onReturn,
    sessions,
    site,
    viewportId,
    visitorId,
  }: StreamOptions
) => {
  const overHttp = site.features.has("ingestion.http");
  const limited = site.features.has("wsky.session_rate_limiting");
  const frames = createFrames(viewportId);
  const work = pendingWork();
  let accepted = false;
  let onAccepted: (() => void)[] = [];
  let ending = endSession;
  let greeting = limited;
  let idle = false;
  let lastActivity = Date.now();
  let socket: Socket | undefined;

  const disabled = () => sessions.current?.rejected === true;

  const sendOverHttp = (visitor: string) => {
    const envelope = JSON.stringify({
      site_id: site.siteId,
      uuid: visitor,
      viewportid: viewportId,
    });
    for (const { frame } of frames.take()) {
      void work.track(
        postFrame(
          signal,
          `${hosts.events}/`,
          `${envelope}\n${JSON.stringify(frame)}`
        )
      );
    }
  };
  const sendOverSocket = (current: Socket, visitor: string) => {
    current.setPrefix({
      beta: sessions.beta ? 1 : 0,
      sid: sessions.current?.id,
      site_id: site.siteId,
      timestamp: Date.now(),
      uuid: visitor,
      viewportid: viewportId,
    });
    if (greeting) {
      greeting = false;
      current.send("init");
    }
    if (ending) {
      ending = false;
      current.send("end_signal");
      current.close();
      sessions.clear();
      return;
    }
    if (!accepted) {
      return;
    }
    const taken = frames.take();
    if (
      taken.some(({ names }) => names.some((name) => visitorEvents.has(name)))
    ) {
      lastActivity = Date.now();
    }
    for (const { frame } of taken) {
      const text = JSON.stringify(frame);
      current.send(
        text.length < largestMessage
          ? text
          : JSON.stringify({
              content_size_too_large: {
                size: megabytes(text.length),
                source: "flush",
                timestamp: Date.now(),
              },
              page_visit_key: frame.page_visit_key,
              viewport_id: frame.viewport_id,
            })
      );
    }
  };

  const endIdleSession = () => {
    idle = true;
    sessions.clear();
    socket?.close();
    socket = undefined;
    frames.clear();
  };
  const flush = () => {
    const visitor = visitorId();
    if (idle || disabled() || !visitor) {
      return;
    }
    if (!accepted) {
      frames.split();
    }
    // Between acceptance and the first connection Hotjar keeps one open frame, so a
    // later tag replaces an earlier one there.
    if (overHttp) {
      if (accepted) {
        sendOverHttp(visitor);
      }
    } else if (socket?.ready) {
      if (Date.now() - lastActivity > idleLimit) {
        endIdleSession();
      } else {
        sendOverSocket(socket, visitor);
      }
    }
  };
  const accept = () => {
    accepted = true;
    const tasks = onAccepted;
    onAccepted = [];
    for (const task of tasks) {
      task();
    }
    flush();
  };
  const leave = () => {
    if (socket?.ready) {
      flush();
      socket?.close();
    }
  };

  /** Prepare for an event. Without a visitor behind it, an ended session stays ended. */
  const prepare = (name: string) => {
    if (signal.aborted) {
      return false;
    }
    const active = visitorEvents.has(name);
    if (overHttp) {
      if (Date.now() - lastActivity > idleLimit && !idle && !active) {
        endIdleSession();
      }
      if (active) {
        lastActivity = Date.now();
      }
    }
    if (idle) {
      if (!active) {
        return false;
      }
      idle = false;
      lastActivity = Date.now();
      onReturn();
    }
    if (disabled()) {
      return false;
    }
    if (overHttp) {
      return true;
    }
    socket ??= createSocket(
      signal,
      `wss://${hosts.socket}/api/v2/client/ws?v=${protocolVersion}&site_id=${site.siteId}`,
      {
        onAccepted: accept,
        onOpen: () => flush(),
        onRejected() {
          sessions.update({ rejected: true });
          leave();
        },
      }
    );
    return socket.open();
  };

  every(signal, flushInterval, flush);
  window.addEventListener("beforeunload", leave, { signal });
  signal.addEventListener("abort", () => frames.clear(), { once: true });

  return {
    /** Hotjar must accept a session first if the site has a rate limit. */
    accept() {
      if (!limited) {
        accept();
      }
    },
    append<Name extends keyof ListedEvents>(
      name: Name,
      value: ListedEvents[Name]
    ) {
      if (prepare(name)) {
        frames.append(name, value);
      }
    },
    flush,
    isolate<Name extends keyof SingleEvents>(
      name: Name,
      value: SingleEvents[Name],
      page: string
    ) {
      if (prepare(name)) {
        frames.isolate(name, value, page);
        flush();
      }
    },
    set<Name extends keyof SingleEvents>(
      name: Name,
      value: SingleEvents[Name]
    ) {
      if (prepare(name)) {
        frames.set(name, value);
      }
    },
    setPage(page: string) {
      frames.setPage(page);
      flush();
    },
    settled: work.settled,
    /** Keep `flush` waiting for work that belongs to the recording. */
    track: work.track,
    /** Run a task once Hotjar has accepted the session. */
    whenAccepted(task: () => void) {
      if (accepted) {
        task();
      } else {
        onAccepted.push(task);
      }
    },
  };
};
export type Stream = ReturnType<typeof createStream>;
