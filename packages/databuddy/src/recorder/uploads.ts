import { every } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { writeStorage } from "@ownside/core/storage";
import { fieldsOf, textOf } from "@ownside/core/values";
import { gzip } from "@ownside/replay/compress";
import { EventType } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

import { readErrorCode } from "../delivery.js";
import { createRequests } from "../requests.js";
import type { Reply } from "../requests.js";
import { createBuffer, hasSnapshot, joinEvents } from "./buffer.js";
import type { StoredEvent } from "./buffer.js";

/** Browsers limit all keepalive requests of a page together. */
const keepaliveLimit = 60_000;
const urgentBytes = 30_000;
const urgentCount = 1000;
const interval = 15_000;
const requestLimit = 15_000;
const hour = 60 * 60 * 1000;

export type EndReason =
  | "backlog_limit"
  | "event_too_large"
  | "page_exit"
  | "quota_exceeded"
  | "recorder_failed"
  | "session_limit"
  | "size_limit"
  | "upload_failed";
/** These leave nothing worth sending when no snapshot has arrived yet. */
const fatal = new Set<EndReason>([
  "event_too_large",
  "recorder_failed",
  "upload_failed",
]);
const restartable = new Set<EndReason>([
  "backlog_limit",
  "page_exit",
  "size_limit",
]);

interface Upload {
  body?: Uint8Array<ArrayBuffer>;
  events: StoredEvent[];
  finish?: EndReason;
  isBeaconed?: boolean;
  /** The page may continue after this end, for example when it was only hidden. */
  isCheckpoint?: boolean;
  isUnanswered?: boolean;
  part: string;
  path: string;
  previous: string | undefined;
  reason: EndReason | undefined;
  sequence: number;
  sessionId: string;
  startedAt: number;
}

export const refusalKey = (clientId: string) =>
  `databuddy_replay_refused:${clientId}`;

export interface UploadHost {
  anonymousId: () => string | undefined;
  apiUrl: string;
  clientId: string;
  /** Databuddy excludes this page from recordings. */
  exclude: (path: string) => void;
  isAllowed: () => boolean;
  /** The visitor does nothing, or cannot see the page. */
  isAway: () => boolean;
  /** Another recording starts, after a limit or for another session. */
  onRestart: () => void;
  /** This part has ended. What waits is still sent. */
  onEnd: (reason: EndReason) => void;
  /** Nothing more is recorded or sent. */
  onHalt: (reason: EndReason | "stopped") => void;
  /** Look for a change of session before each upload. */
  onPump: () => void;
  path: () => string;
}

/** Deliver a recording in numbered requests that the API can put together again. */
export const createUploads = (
  signal: AbortSignal,
  host: UploadHost,
  firstSession: string
) => {
  const { apiUrl, clientId } = host;
  const buffer = createBuffer();
  const requests = createRequests({
    allowed: () => !signal.aborted,
    apiUrl,
    initialRetryDelay: 0,
    maxRetries: 0,
    query: {},
  });
  let acknowledged = 0;
  let checkpointAt = -1;
  let current: Upload | undefined;
  let endReason: EndReason | undefined;
  let hasRecorded = false;
  let isKnownPart = false;
  let isRefused = false;
  let isSending = false;
  let isSnapshotStored = false;
  let hasFullSnapshot = false;
  let nextSession: string | undefined;
  let part = randomId();
  let previous: string | undefined;
  let queued: Upload[] = [];
  let reason: EndReason | undefined;
  let retryAt = 0;
  let round = 0;
  let sequence = 0;
  let sessionId = firstSession;

  const describe = (
    events: StoredEvent[],
    details: Partial<Upload> = {}
  ): Upload => ({
    events,
    part,
    path: events[0]?.path ?? host.path(),
    previous,
    reason,
    sequence,
    sessionId,
    startedAt: events[0]?.timestamp ?? Date.now(),
    ...details,
  });
  const take = (limit?: number) => {
    const events = buffer.take(limit);
    if (!events.length) {
      return;
    }
    const upload = describe(events);
    sequence += 1;
    return upload;
  };
  const queryOf = (upload: Upload, encoding: "gzip" | "json") => {
    const { finish, sequence: number, startedAt } = upload;
    return {
      client_id: clientId,
      enc: encoding,
      part: upload.part,
      path: upload.path,
      seq: number,
      sid: upload.sessionId,
      t: startedAt,
      ...(host.anonymousId() && { anonymous_id: host.anonymousId() }),
      ...(upload.previous && { previous: upload.previous }),
      ...(upload.reason && { reason: upload.reason }),
      ...(finish && { finish }),
    };
  };

  const dropUploads = () => {
    current = undefined;
    queued = [];
    retryAt = 0;
  };
  /** Begin another part of the recording, with a new snapshot. */
  const restart = (session: string, cause?: EndReason) => {
    previous = session === sessionId && isSnapshotStored ? part : undefined;
    reason = previous ? cause : undefined;
    sessionId = session;
    part = randomId();
    sequence = 0;
    acknowledged = 0;
    checkpointAt = -1;
    endReason = undefined;
    isSnapshotStored = false;
    hasFullSnapshot = false;
    nextSession = undefined;
    dropUploads();
    buffer.reset();
    host.onRestart();
  };
  const halt = (cause: EndReason | "stopped") => {
    dropUploads();
    buffer.clear();
    requests.cancel();
    host.onHalt(cause);
  };
  const conclude = (cause: EndReason) => {
    if (isRefused) {
      halt(cause === "quota_exceeded" ? cause : "stopped");
    } else if (nextSession) {
      restart(nextSession);
    } else if (isKnownPart && isSnapshotStored && restartable.has(cause)) {
      restart(sessionId, cause);
    } else if (isSnapshotStored || cause !== "page_exit") {
      halt(endReason ?? cause);
    } else {
      restart(sessionId);
    }
  };
  /** Accept no more events for this part. What waits is still sent. */
  const end = (cause: EndReason) => {
    endReason ??= cause;
    if (!hasFullSnapshot) {
      buffer.clear();
    }
  };

  const noteRefusal = (code: string, session: string) => {
    const now = Date.now();
    const note =
      code === "REPLAY_QUOTA_EXCEEDED"
        ? { endsAt: now + 24 * hour, sessionId: session }
        : { endsAt: now + hour };
    const isKnown = [
      "REPLAY_NOT_ENABLED",
      "REPLAY_QUOTA_EXCEEDED",
      "REPLAY_VISITOR_SESSION_LIMIT",
    ].includes(code);
    if (isKnown) {
      writeStorage("localStorage", refusalKey(clientId), JSON.stringify(note));
      isRefused = true;
    }
    return isKnown;
  };
  const fail = (upload: Upload, reply: Reply) => {
    const code = reply.ok ? "" : readErrorCode(reply.data);
    noteRefusal(code, upload.sessionId);
    const isMarker = upload.isCheckpoint && !upload.events.length;
    if (!reply.ok && reply.retryable) {
      retryAt = Date.now() + interval;
    } else if (isRefused && !isSnapshotStored) {
      halt(code === "REPLAY_QUOTA_EXCEEDED" ? "quota_exceeded" : "stopped");
    } else if (isMarker) {
      current = undefined;
      checkpointAt = acknowledged;
    } else if (
      checkpointAt === upload.sequence &&
      code === "REPLAY_SEQUENCE_CONFLICT"
    ) {
      restart(sessionId, "page_exit");
    } else if (upload.finish && !upload.isCheckpoint) {
      halt("stopped");
    } else {
      dropUploads();
      buffer.clear();
      sequence = acknowledged;
      const causes = new Map<string, EndReason>([
        ["REPLAY_QUOTA_EXCEEDED", "quota_exceeded"],
        ["REPLAY_SESSION_TOO_LARGE", "session_limit"],
        ...(isSnapshotStored
          ? ([["REPLAY_PART_TOO_LARGE", "size_limit"]] as const)
          : []),
      ]);
      endReason = causes.get(code) ?? "upload_failed";
      host.onEnd(endReason);
    }
  };
  const accept = (upload: Upload, reply: Reply & { ok: true }) => {
    if (reply.status === 204) {
      if (reply.headers?.get("Databuddy-Replay-Excluded") !== "page") {
        halt("stopped");
        return;
      }
      host.exclude(upload.path);
      if (upload.events.length) {
        dropUploads();
        buffer.clear();
        hasFullSnapshot = false;
        ({ sequence } = upload);
        return;
      }
    } else {
      isKnownPart = textOf(fieldsOf(reply.data).partId) === upload.part;
      acknowledged = Math.max(
        acknowledged,
        upload.sequence + (upload.events.length ? 1 : 0)
      );
      isSnapshotStored ||= hasSnapshot(upload.events);
      hasRecorded ||=
        upload.sessionId === sessionId && upload.events.length > 0;
    }
    current = undefined;
    retryAt = 0;
    if (upload.isCheckpoint) {
      checkpointAt = acknowledged;
    } else if (upload.finish) {
      conclude(upload.finish);
    }
  };
  const isUrgent = () =>
    buffer.events.length >= urgentCount || buffer.bytes >= urgentBytes;
  const nextEnd = () => {
    if (!endReason && !nextSession) {
      return;
    }
    const finish = endReason ?? "page_exit";
    const isUnfinished = isSnapshotStored ? !isKnownPart : !fatal.has(finish);
    const isFull =
      finish === "size_limit" && buffer.rejection === finish && !nextSession;
    if (isUnfinished || isFull) {
      conclude(finish);
      return;
    }
    return describe([], { finish, sequence: acknowledged });
  };
  const nextUpload = (): Upload | undefined => {
    const isAway = host.isAway() && !endReason && !nextSession;
    const taken = hasFullSnapshot
      ? ((isSnapshotStored ? take(keepaliveLimit) : undefined) ?? take())
      : undefined;
    if (taken) {
      return isKnownPart && isAway
        ? { ...taken, finish: "page_exit", isCheckpoint: true }
        : taken;
    }
    if (isAway) {
      return isKnownPart && isSnapshotStored && checkpointAt !== acknowledged
        ? describe([], {
            finish: "page_exit",
            isCheckpoint: true,
            sequence: acknowledged,
          })
        : undefined;
    }
    return nextEnd();
  };
  const send = async (upload: Upload) => {
    const turn = round;
    upload.body ??= await gzip(joinEvents(upload.events));
    const { byteLength } = upload.body;
    if (signal.aborted || turn !== round || !host.isAllowed()) {
      return;
    }
    upload.isUnanswered = true;
    const reply = await requests.post(
      "/replay",
      null,
      queryOf(upload, "gzip"),
      {
        body: upload.body,
        headers: {},
        keepalive: byteLength <= keepaliveLimit,
        timeout: requestLimit + byteLength / 8,
      }
    );
    if (reply.status !== null) {
      upload.isUnanswered = false;
    }
    if (signal.aborted || turn !== round) {
      return;
    }
    if (reply.ok) {
      accept(upload, reply);
    } else {
      fail(upload, reply);
    }
  };
  const pump = async () => {
    if (signal.aborted || !host.isAllowed()) {
      return;
    }
    host.onPump();
    if (signal.aborted || isSending || Date.now() < retryAt) {
      return;
    }
    const upload = current ?? queued.shift() ?? nextUpload();
    if (!upload) {
      return;
    }
    current = upload;
    isSending = true;
    await send(upload);
    isSending = false;
    const hasMore =
      endReason ||
      nextSession ||
      queued.length > 0 ||
      isUrgent() ||
      hasSnapshot(buffer.events) ||
      (host.isAway() &&
        (checkpointAt !== acknowledged || buffer.events.length > 0));
    if (hasMore) {
      await pump();
    }
  };

  const sendBeacon = (upload: Upload, budget: number) => {
    if (upload.isBeaconed) {
      return 0;
    }
    const body = new Blob([upload.body ?? joinEvents(upload.events)], {
      type: "text/plain",
    });
    const query = new URLSearchParams(
      Object.entries(queryOf(upload, upload.body ? "gzip" : "json")).map(
        ([name, value]) => [name, String(value)]
      )
    );
    const isSent =
      body.size <= budget &&
      navigator.sendBeacon?.(`${apiUrl}/replay?${query}`, body);
    if (!isSent) {
      return;
    }
    upload.isBeaconed = true;
    return body.size;
  };
  /** Queue what is recorded and add the end of the part. */
  const queueLast = (
    finish: EndReason,
    isCheckpoint: boolean,
    mayFinish: boolean,
    outbox: { deliver: (upload: Upload) => boolean; left: () => number }
  ) => {
    while (buffer.events.length) {
      const taken = take(outbox.left());
      if (!taken) {
        return;
      }
      const isLast = mayFinish && !buffer.events.length;
      const upload = isLast ? { ...taken, finish, isCheckpoint } : taken;
      queued.push(upload);
      if (!outbox.deliver(upload)) {
        return;
      }
    }
    if (!mayFinish) {
      return;
    }
    const last = queued.at(-1) ?? current;
    const isFinished = last?.finish && (isCheckpoint || !last.isCheckpoint);
    if (isFinished || (isCheckpoint && sequence === checkpointAt)) {
      return;
    }
    const marker = describe([], { finish, isCheckpoint });
    if (!isCheckpoint) {
      queued.push(marker);
    }
    outbox.deliver(marker);
  };
  /** Hand everything to the browser before the page may disappear. */
  const sendLast = (finish: EndReason, isCheckpoint: boolean) => {
    const waiting = current;
    const isFirst =
      !isSnapshotStored &&
      waiting?.isUnanswered === true &&
      hasSnapshot(waiting.events);
    if (!isSnapshotStored && !isFirst) {
      return;
    }
    const sentBytes = isSending ? (waiting?.body?.byteLength ?? 0) : 0;
    const isUnderway = sentBytes > 0 && sentBytes <= keepaliveLimit;
    let budget = keepaliveLimit - (isUnderway ? sentBytes : 0);
    const deliver = (upload: Upload) => {
      const size = sendBeacon(upload, budget);
      budget -= size ?? 0;
      return size !== undefined;
    };
    if (waiting && !isUnderway && !isFirst && !deliver(waiting)) {
      return;
    }
    if (queued.every((upload) => deliver(upload))) {
      queueLast(finish, isCheckpoint, isKnownPart || isFirst, {
        deliver,
        left: () => budget,
      });
    }
  };

  every(signal, interval, pump);
  signal.addEventListener("abort", () => {
    requests.cancel();
    dropUploads();
    buffer.clear();
  });
  return {
    /** Add an event, unless this part has ended. */
    add(event: ReplayEvent) {
      if (endReason || nextSession) {
        return;
      }
      const isSnapshot = event.type === EventType.FullSnapshot;
      const isStored = buffer.push(event, host.path());
      const isTooLarge =
        isSnapshot && !hasFullSnapshot && buffer.isTooLargeForOnePart;
      if (!isStored || isTooLarge) {
        const cause = buffer.rejection ?? "event_too_large";
        end(cause);
        host.onEnd(cause);
        pump();
        return;
      }
      hasFullSnapshot ||= isSnapshot;
      if (isSnapshot) {
        setTimeout(pump, 0);
      } else if (isUrgent()) {
        pump();
      }
    },
    end(cause: EndReason) {
      end(cause);
      pump();
    },
    get hasEnded() {
      return endReason !== undefined || nextSession !== undefined;
    },
    get hasRecorded() {
      return hasRecorded;
    },
    pump,
    sendLast,
    /** Continue with another session. A new visitor's events never mix with earlier ones. */
    switchSession(id: string, isNewVisitor: boolean) {
      if (id === sessionId && !isNewVisitor) {
        return;
      }
      if (isNewVisitor) {
        round += 1;
        requests.cancel();
        dropUploads();
        buffer.reset();
        isSnapshotStored = false;
        restart(id);
      } else {
        nextSession = id;
      }
      pump();
    },
  };
};
export type Uploads = ReturnType<typeof createUploads>;
