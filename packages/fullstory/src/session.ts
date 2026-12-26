import { randomId } from "@ownside/core/crypto";

import type { IdentityStore } from "./identity.js";

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
export const isUuid = (text: string) => uuid.test(text);

const minute = 60_000;
const longestSession = 24 * 60 * minute;
const longestPause = 30 * minute;

export interface SessionChoice {
  isNew: boolean;
  pageCount: number;
  pageId: string;
  /** Why the visit did not continue. */
  reason: string | undefined;
  sessionId: string;
  startedAt: number;
  userId: string;
}

/** Say why the saved session cannot continue. */
const endOf = (
  { current, lastActivity }: IdentityStore,
  now: number,
  maximumPages: number
) => {
  const { pageCount = 0, sessionId, sessionStart = 0, userId } = current;
  if (!isUuid(userId)) {
    return `uid ${userId}`;
  }
  if (!isUuid(sessionId)) {
    return `sid ${sessionId}`;
  }
  const age = Math.abs(now - sessionStart);
  if (sessionStart === 0 || age >= longestSession) {
    return `exp sid: ${sessionStart}ms ${age}ms`;
  }
  const last = lastActivity ?? sessionStart;
  const pause = Math.abs(now - Math.max(last, sessionStart));
  if (pause >= longestPause) {
    return `exp lua: ${last}ms ${pause}ms`;
  }
  return pageCount >= maximumPages ? `pages: ${pageCount}` : undefined;
};

/** Continue the saved session of the visitor or begin a new one. */
export const chooseSession = (
  identity: IdentityStore,
  maximumPages: number
): SessionChoice => {
  const now = Date.now();
  const { pageCount = 0, sessionId, sessionStart, userId } = identity.current;
  const reason = endOf(identity, now, maximumPages);
  const shared = { pageId: randomId(), reason };
  return reason === undefined
    ? {
        ...shared,
        isNew: false,
        pageCount: pageCount + 1,
        sessionId,
        startedAt: sessionStart ?? now,
        userId,
      }
    : {
        ...shared,
        isNew: true,
        pageCount: 1,
        sessionId: randomId(),
        startedAt: now,
        userId: isUuid(userId) ? userId : randomId(),
      };
};

const states = { active: 2, discarded: 3, pending: 1 };
const longestUid = 256;

/** Take over a session ID that an integration supplied. Another one starts a new visit. */
export const adoptSessionUid = (
  identity: IdentityStore,
  uid: string | undefined
) => {
  const { discardedSessionUid, sessionUid } = identity.current;
  if (
    !uid ||
    uid.length >= longestUid ||
    uid === sessionUid ||
    uid === discardedSessionUid
  ) {
    return;
  }
  identity.lastActivity = undefined;
  identity.update({
    discardedSessionUid: undefined,
    pageCount: undefined,
    sessionId: "",
    sessionStart: undefined,
    sessionUid: uid,
    sessionUidSince: undefined,
    sessionUidState: states.pending,
    userId: "",
  });
};

/** A supplied session ID is valid for one visit of at most a day. */
export const settleSessionUid = (
  identity: IdentityStore,
  isNewSession: boolean,
  wanted: string | undefined
) => {
  const {
    discardedSessionUid,
    sessionStart,
    sessionUid,
    sessionUidSince,
    sessionUidState,
  } = identity.current;
  if (!sessionUid) {
    return wanted &&
      sessionUidState === states.discarded &&
      discardedSessionUid === wanted
      ? { discarded: wanted }
      : {};
  }
  if (sessionUidState === states.pending) {
    identity.update({
      sessionUidSince: Date.now(),
      sessionUidState: states.active,
    });
    return { active: sessionUid };
  }
  const since = sessionUidSince ?? sessionStart ?? 0;
  const isOld = since !== 0 && Math.abs(Date.now() - since) >= longestSession;
  if (!isNewSession && !isOld) {
    return { active: sessionUid };
  }
  identity.update({
    discardedSessionUid: sessionUid,
    sessionUid: undefined,
    sessionUidSince: undefined,
    sessionUidState: states.discarded,
  });
  return { discarded: sessionUid };
};
