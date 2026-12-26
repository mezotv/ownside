import { isNumber, isText, parseFields } from "@ownside/core/values";

import { hexId } from "./clock.js";

export interface ReplaySession {
  id: string;
  started: number;
  lastActivity: number;
  segmentId: number;
  /** Send everything, keep the last minute until an error, or record nothing. */
  sampled: "session" | "buffer" | false;
  previousSessionId?: string | undefined;
  /** An error was reported, so the buffer is about to be sent. */
  dirty: boolean;
}
export interface SessionLimits {
  sessionIdleExpire: number;
  maxReplayDuration: number;
}

const storageKey = "sentryReplaySession";
const storage = () => {
  try {
    return globalThis.sessionStorage;
  } catch {
    // The browser blocks storage for this page.
  }
};
export const saveSession = (session: ReplaySession) => {
  try {
    storage()?.setItem(storageKey, JSON.stringify(session));
  } catch {
    // Without storage the replay ends with this page.
  }
};
export const deleteSession = () => {
  try {
    storage()?.removeItem(storageKey);
  } catch {
    // Nothing was stored.
  }
};

const loadSession = (): ReplaySession | undefined => {
  const stored = parseFields(storage()?.getItem(storageKey));
  if (!stored) {
    return;
  }
  const now = Date.now();
  const { id, lastActivity, previousSessionId, sampled, segmentId, started } =
    stored;
  return {
    dirty: stored.dirty === true,
    id: isText(id) && id ? id : hexId(),
    lastActivity: isNumber(lastActivity) && lastActivity ? lastActivity : now,
    previousSessionId: isText(previousSessionId)
      ? previousSessionId
      : undefined,
    sampled: sampled === "session" || sampled === "buffer" ? sampled : false,
    segmentId: isNumber(segmentId) ? segmentId : 0,
    started: isNumber(started) && started ? started : now,
  };
};

export const isPast = (start: number, limit: number) =>
  limit !== 0 && (limit < 0 || start + limit <= Date.now());
/** A session that is still buffering has sent nothing, so it cannot be too old. */
export const isOver = (session: ReplaySession, limits: SessionLimits) =>
  (isPast(session.started, limits.maxReplayDuration) ||
    isPast(session.lastActivity, limits.sessionIdleExpire)) &&
  !(session.sampled === "buffer" && session.segmentId === 0);

const sample = (rate: number, allowBuffering: boolean) => {
  if (Math.random() < rate) {
    return "session";
  }
  return allowBuffering ? "buffer" : false;
};

/** Continue the session of this tab or start a new one. */
export const openSession = (
  limits: SessionLimits,
  options: {
    allowBuffering: boolean;
    previousSessionId?: string | undefined;
    sampleRate: number;
    sticky: boolean;
  }
): ReplaySession => {
  const existing = options.sticky ? loadSession() : undefined;
  if (existing && !isOver(existing, limits)) {
    return existing;
  }
  const now = Date.now();
  const session: ReplaySession = {
    dirty: false,
    id: hexId(),
    lastActivity: now,
    previousSessionId: existing?.id ?? options.previousSessionId,
    sampled: sample(options.sampleRate, options.allowBuffering),
    segmentId: 0,
    started: now,
  };
  if (options.sticky) {
    saveSession(session);
  }
  return session;
};
