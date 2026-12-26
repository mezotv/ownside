import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { numberOf, textOf } from "@ownside/core/values";

import type { SessionCookies } from "./cookies.js";
import { createRecordingID, createTabID, recordingTime } from "./ids.js";
import type { Settings } from "./options.js";
import type { MessageName } from "./schema.js";

const interactions = new Set<MessageName>([
  "browser.InputChangeEvent",
  "browser.InputEvent",
  "browser.MouseEvent",
  "browser.ScrollEvent",
]);
const longestBuffer = 1000;

export interface StartOptions {
  /** Forget the identified user, because the page asked for a new session. */
  clearsIdentifiedUser?: boolean | undefined;
  isLookbackSnapshot?: boolean;
  /** Join a session before anything was recorded. */
  limitedReset?: boolean;
  /** Hold events back until the visitor is active. */
  shouldBuffer?: boolean | undefined;
}
/** Another context, such as a frame or an app, that shares the session. */
export interface SessionLink {
  /** This page waits for the other context before it records. */
  readonly isWaiting: boolean;
  onActivity: (time: number) => void;
  onNewSession: () => void;
  onRecordingStatus: (
    recordingID: string,
    sessionID: number,
    status: boolean
  ) => void;
  onStart: () => void;
}
export interface SessionHooks {
  addStateLog: (message: string) => void;
  clearPending: (recordingID: string, sessionID: number) => void;
  /** Whether an upload of the regular loop waits for its reply. */
  isSending: () => boolean;
  onActivity: () => void;
  onActivityTime: (time: number) => void;
  onBufferOverflow: () => void;
  onNewSession: (options: StartOptions) => void;
  onThreshold: () => void;
  pendingSize: () => number;
}
export interface SharedActivity {
  clearsIdentifiedUser?: boolean | undefined;
  confirmed?: boolean | undefined;
  hasActivity?: boolean | undefined;
  isBuffering?: boolean | undefined;
  lastActivity: number;
  recordingID: string;
  sessionID: number;
}
type Capture = (isIdle: boolean) => void;

export interface SessionInfo {
  allowedBytes: number;
  capturedBytes: number;
  clearsIdentifiedUser: boolean;
  hasActivity: boolean;
  iframeID: number | undefined;
  isAnonymous: boolean | undefined;
  lastActivityTime: number;
  /** False limits how much is recorded before a session is confirmed. */
  lookbackEnabled: boolean | undefined;
  lookbackLoopCount: number;
  originalStartTime: number;
  recordingConditionThreshold: number | undefined;
  recordingID: string;
  recordingStatuses: Record<string, Record<string, boolean>>;
  seenSeqID: number;
  sentSeqID: number;
  seqID: number;
  sessionID: number;
  startTime: number;
  tabID: string;
  threadID: number;
  triggeredSessions: number[];
  userID: string | undefined;
  webViewID: number | undefined;
}
const createInfo = (now: number): SessionInfo => ({
  allowedBytes: Number.POSITIVE_INFINITY,
  capturedBytes: 0,
  clearsIdentifiedUser: false,
  hasActivity: false,
  iframeID: undefined,
  isAnonymous: undefined,
  lastActivityTime: now,
  lookbackEnabled: undefined,
  lookbackLoopCount: 0,
  originalStartTime: now,
  recordingConditionThreshold: undefined,
  recordingID: createRecordingID(),
  recordingStatuses: {},
  seenSeqID: 0,
  sentSeqID: 0,
  seqID: 0,
  sessionID: 0,
  startTime: now,
  tabID: createTabID(),
  threadID: 0,
  triggeredSessions: [],
  userID: undefined,
  webViewID: undefined,
});
const label = (recordingID: string, sessionID: number) =>
  `${recordingID}/${sessionID}`;

const readShared = (stored: Fields | undefined) => {
  const recordingID = textOf(stored?.recordingID);
  const sessionID = numberOf(stored?.sessionID);
  if (!stored || recordingID === undefined || sessionID === undefined) {
    return;
  }
  const webViewID = Number(stored.webViewID ?? Number.NaN);
  return {
    clearsIdentifiedUser: stored.clearsIdentifiedUser === true,
    confirmed: stored.confirmed === true,
    hasActivity: stored.hasActivity === true,
    isAnonymous:
      stored.isAnonymous === undefined
        ? undefined
        : stored.isAnonymous === true,
    isBuffering:
      stored.isBuffering === undefined
        ? undefined
        : stored.isBuffering === true,
    lastActivity: numberOf(stored.lastActivity) ?? 0,
    recordingConditionThreshold: numberOf(stored.recordingConditionThreshold),
    recordingID,
    sessionID,
    userID: textOf(stored.userID),
    webViewID: Number.isNaN(webViewID) ? undefined : webViewID,
  };
};

/**
 * Decide which session events belong to. Tabs share it through cookies, idle time ends
 * it, and events wait until the page knows which one it records to.
 */
export const createSession = ({
  cookies,
  hooks,
  settings,
  signal,
}: {
  cookies: SessionCookies;
  hooks: SessionHooks;
  settings: Settings;
  signal: AbortSignal;
}) => {
  const info = createInfo(Date.now());
  const status = {
    didSetupFilters: false,
    isBuffering: true,
    isConsoleDisabled: false,
    isDisabled: false,
    isInactive: false,
    isReduxDisabled: false,
    isTruncated: false,
    isUnloaded: false,
  };
  const links: SessionLink[] = [];
  let buffered: Capture[] = [];
  let lastInteraction = Date.now();
  let previous: { recordingID: string; sessionID: number } | undefined;
  let isPostponing = false;
  let postponed: (() => void) | undefined;
  let lookbackTimer: (() => void) | undefined;
  let activityTimer: (() => void) | undefined;
  let latestActivity: number | undefined;
  let hasHeartbeat = false;
  let hasWatcher = false;
  let isNewTab = false;

  const isLive = () => !status.isDisabled && !status.isUnloaded;
  const statusOf = (recordingID: string, sessionID: number) =>
    info.recordingStatuses[recordingID]?.[sessionID];
  const current = () => statusOf(info.recordingID, info.sessionID);

  const persist = (lastActivity: number) => {
    if (!settings.shouldConnectTabs) {
      return;
    }
    info.lastActivityTime = lastActivity;
    const { isAnonymous, userID } = info;
    cookies.setSession({
      clearsIdentifiedUser: info.clearsIdentifiedUser,
      confirmed: current(),
      hasActivity: info.hasActivity,
      isAnonymous,
      isBuffering: status.isBuffering,
      lastActivity,
      recordingConditionThreshold: info.recordingConditionThreshold,
      recordingID: info.recordingID,
      sessionID: info.sessionID,
      userID,
      webViewID: info.webViewID,
    });
  };
  const setStatus = (
    recordingID: string,
    sessionID: number,
    value: boolean
  ) => {
    info.recordingStatuses[recordingID] = {
      ...info.recordingStatuses[recordingID],
      [sessionID]: value,
    };
    const stored = cookies.session();
    cookies.setSession({
      ...stored,
      confirmed: value,
      lastActivity: Math.max(
        numberOf(stored?.lastActivity) ?? 0,
        info.lastActivityTime
      ),
      recordingID,
      sessionID,
    });
    for (const link of links) {
      link.onRecordingStatus(recordingID, sessionID, value);
    }
  };
  const confirm = (recordingID: string, sessionID: number) => {
    if (statusOf(recordingID, sessionID)) {
      return false;
    }
    setStatus(recordingID, sessionID, true);
    hooks.addStateLog(
      `Session ${label(recordingID, sessionID)} confirmed for tab ${info.tabID}`
    );
    if (info.lookbackEnabled !== false) {
      info.triggeredSessions.push(sessionID);
    }
    return true;
  };
  const setThreshold = (threshold: number | undefined) => {
    info.recordingConditionThreshold = threshold;
    hooks.onThreshold();
  };

  const flush = () => {
    const wasBuffering = status.isBuffering;
    status.isBuffering = false;
    if (wasBuffering) {
      persist(info.lastActivityTime);
    }
    while (buffered.length > 0) {
      buffered.shift()?.(false);
    }
  };

  const startHeartbeat = () => {
    if (hasHeartbeat) {
      return;
    }
    hasHeartbeat = true;
    const beat = () => {
      if (!isLive()) {
        hasHeartbeat = false;
        return;
      }
      cookies.setHeartbeat(Date.now());
      later(
        signal,
        Math.max(300, settings.newSessionTimeThreshold - 100),
        beat
      );
    };
    beat();
  };

  // The functions below start one another, so they live on one object.
  const flow = {
    /** Restart the recording when much was recorded and nothing confirmed it. */
    checkLookback() {
      lookbackTimer = undefined;
      const isSettled =
        current() || (status.didSetupFilters && info.lookbackEnabled);
      if (isSettled || status.isDisabled) {
        return;
      }
      if (
        info.lookbackEnabled === false &&
        hooks.pendingSize() > settings.limitedLookbackSize
      ) {
        info.lookbackLoopCount += 1;
        hooks.addStateLog(
          `lookbackLoop resetting session state for tab ${info.tabID}. lookback window started at ${new Date(info.startTime).toISOString()}. lookbackLoopCount: ${info.lookbackLoopCount}.`
        );
        flow.startNext({ isLookbackSnapshot: true });
        flush();
      }
      flow.startLookback();
    },
    /** Compare this page with the session that other tabs announce. */
    follow({ limitedReset = true, shouldBuffer }: StartOptions = {}) {
      const now = Date.now();
      const recent = now - settings.newSessionTimeThreshold;
      const stored = readShared(cookies.session());
      const isUsable =
        stored &&
        (Number(cookies.heartbeat() ?? 0) > recent ||
          stored.lastActivity > recent) &&
        stored.lastActivity > now - settings.inactivityTimeThreshold;
      if (!isUsable) {
        isNewTab = true;
        hooks.addStateLog(
          stored
            ? "previous session expired"
            : "nothing stored from an earlier session"
        );
        if (current()) {
          confirm(info.recordingID, info.sessionID);
        }
        return;
      }
      const isOther =
        stored.recordingID !== info.recordingID ||
        stored.sessionID !== info.sessionID;
      info.lastActivityTime = stored.lastActivity;
      info.hasActivity = stored.hasActivity;
      info.webViewID = stored.webViewID;
      if (stored.recordingConditionThreshold !== undefined) {
        setThreshold(stored.recordingConditionThreshold);
      }
      if (settings.persistUserIdInfo) {
        info.userID = stored.userID;
        info.isAnonymous = stored.isAnonymous;
      }
      const { recordingID, sessionID } = stored;
      if (isOther && info.seqID > 0) {
        hooks.addStateLog(
          `the start found another recording in the cookie (own ${label(info.recordingID, info.sessionID)}, found ${label(recordingID, sessionID)})`
        );
        flow.startSpecific(recordingID, sessionID, {
          limitedReset,
          shouldBuffer,
        });
      } else {
        info.recordingID = recordingID;
        info.sessionID = sessionID;
      }
      if (stored.confirmed) {
        confirm(recordingID, sessionID);
      }
    },
    /** Take over activity from another tab or frame, and follow it to a newer session. */
    share(shared: SharedActivity) {
      const { recordingID } = shared;
      let { lastActivity, sessionID } = shared;
      if (lastActivity > info.lastActivityTime) {
        info.lastActivityTime = lastActivity;
        for (const link of links) {
          link.onActivity(lastActivity);
        }
      } else {
        lastActivity = info.lastActivityTime;
      }
      if (info.hasActivity !== (shared.hasActivity ?? false)) {
        info.hasActivity = true;
      }
      const options = {
        clearsIdentifiedUser: shared.clearsIdentifiedUser,
        shouldBuffer: shared.isBuffering ?? true,
      };
      if (recordingID !== info.recordingID) {
        hooks.addStateLog(
          `connected tab watcher found new session (${label(info.recordingID, info.sessionID)} -> ${label(recordingID, sessionID)})`
        );
        flow.startSpecific(recordingID, sessionID, options);
      } else if (sessionID > info.sessionID) {
        hooks.addStateLog(
          `another tab moved on from session ${info.sessionID} to ${sessionID}`
        );
        flow.startSpecific(recordingID, sessionID, options);
      } else {
        ({ sessionID } = info);
      }
      if (shared.confirmed) {
        confirm(recordingID, shared.sessionID);
      }
      return { ...shared, lastActivity, sessionID };
    },
    start(
      recordingID: string,
      sessionID: number,
      resetThreshold: boolean,
      options: StartOptions
    ) {
      const { clearsIdentifiedUser, isLookbackSnapshot, limitedReset } =
        options;
      const shouldBuffer = options.shouldBuffer ?? true;
      if (
        !isLookbackSnapshot &&
        info.lookbackEnabled === false &&
        current() === false
      ) {
        hooks.addStateLog(
          `dropped the waiting events of a session that was never confirmed: ${label(info.recordingID, info.sessionID)}`
        );
        hooks.clearPending(info.recordingID, info.sessionID);
      }
      const now = Date.now();
      lastInteraction = shouldBuffer ? now : info.lastActivityTime;
      Object.assign(info, {
        allowedBytes: 0,
        capturedBytes: 0,
        clearsIdentifiedUser: Boolean(clearsIdentifiedUser),
        hasActivity: false,
        lastActivityTime: lastInteraction,
        recordingID,
        seenSeqID: 0,
        sentSeqID: 0,
        seqID: 0,
        sessionID,
        startTime: now,
        threadID: 0,
      });
      if (clearsIdentifiedUser) {
        info.userID = undefined;
        info.isAnonymous = undefined;
      }
      if (resetThreshold) {
        info.recordingConditionThreshold = undefined;
      }
      Object.assign(status, {
        isBuffering: shouldBuffer,
        isConsoleDisabled: false,
        isDisabled: false,
        isInactive: false,
        isReduxDisabled: false,
      });
      if (!isLookbackSnapshot) {
        isNewTab = false;
        info.originalStartTime = now;
        info.lookbackLoopCount = 0;
        status.didSetupFilters = false;
        flow.startLookback();
      }
      if (!limitedReset) {
        buffered = [];
        persist(info.lastActivityTime);
      }
      for (const link of links) {
        link.onNewSession();
      }
      hooks.onNewSession(options);
      startHeartbeat();
      flow.watchTabs();
    },
    startLookback() {
      lookbackTimer ??= later(
        signal,
        settings.lookbackLoopInterval,
        flow.checkLookback
      );
    },
    startNext(options: StartOptions = {}) {
      const { recordingID, sessionID } = info;
      const isStored =
        (current() !== false || info.lookbackEnabled === true) &&
        (info.sentSeqID > 0 || (info.seenSeqID > 0 && hooks.isSending()));
      previous =
        !options.isLookbackSnapshot && isStored
          ? { recordingID, sessionID }
          : undefined;
      flow.follow({ limitedReset: false, shouldBuffer: options.shouldBuffer });
      if (info.recordingID !== recordingID || info.sessionID !== sessionID) {
        return;
      }
      hooks.addStateLog(
        `startNextSession from ${label(recordingID, sessionID)} in tab ${info.tabID} (started at ${new Date(info.startTime).toISOString()})`
      );
      flow.start(createRecordingID(), 0, !options.isLookbackSnapshot, options);
    },
    startSpecific(
      recordingID: string,
      sessionID: number,
      options: StartOptions = {}
    ) {
      if (info.recordingID === recordingID && info.sessionID === sessionID) {
        return;
      }
      hooks.addStateLog(
        `startSpecificSession called with ${label(recordingID, sessionID)}`
      );
      previous = undefined;
      flow.start(recordingID, sessionID, false, options);
    },
    watchTabs() {
      if (hasWatcher || !settings.shouldConnectTabs) {
        return;
      }
      hasWatcher = true;
      const stop = every(signal, settings.connectedTabCheckInterval, () => {
        if (!isLive()) {
          hasWatcher = false;
          stop();
          return;
        }
        const shared = readShared(cookies.session());
        if (!shared) {
          return;
        }
        const theirs = recordingTime(shared.recordingID);
        const ours = recordingTime(info.recordingID);
        const isOlder =
          theirs !== undefined &&
          ours !== undefined &&
          (theirs < ours ||
            (theirs === ours && shared.recordingID < info.recordingID));
        if (shared.recordingID === info.recordingID || !isOlder) {
          flow.share(shared);
        }
      });
    },
  };

  const noteActivity = (time: number) => {
    if (
      !info.hasActivity &&
      time > info.startTime + settings.activeUserPingTimeout
    ) {
      info.hasActivity = true;
    }
    if (time - lastInteraction > settings.activeUserPingTimeout) {
      persist(time);
      for (const link of links) {
        link.onActivity(time);
      }
      lastInteraction = time;
      hooks.onActivity();
    }
    hooks.onActivityTime(time);
  };
  const updateActivity = (time: number) => {
    if (activityTimer) {
      latestActivity = time;
      return;
    }
    noteActivity(time);
    activityTimer = later(signal, 100, () => {
      activityTimer = undefined;
      const latest = latestActivity;
      latestActivity = undefined;
      if (latest !== undefined) {
        updateActivity(latest);
      }
    });
  };
  const whenRegistered = (task: () => void, message: string) => {
    if (isPostponing) {
      hooks.addStateLog(message);
      postponed = task;
    } else {
      task();
    }
  };
  const checkBufferedActivity = (time: number) => {
    const elapsed = time - info.startTime;
    if (elapsed > settings.inactivityTimeThreshold) {
      hooks.addStateLog(
        "activity in the buffer came after the inactivity limit"
      );
      flow.startNext();
      info.recordingStatuses = {};
    } else if (elapsed > settings.activeUserPingTimeout) {
      hooks.addStateLog(
        "activity in the buffer came after the ping limit, so the buffer is sent"
      );
      flush();
    }
  };

  return {
    /** Record an event now, or when the buffer is released. */
    capture(time: number, type: MessageName, record: Capture) {
      if (status.isDisabled && !status.isInactive) {
        return;
      }
      const isInteraction = interactions.has(type);
      const run = () => {
        const isIdle =
          !status.isDisabled &&
          time - info.lastActivityTime > settings.inactivityTimeThreshold;
        if (isIdle) {
          status.isInactive = true;
          status.isDisabled = true;
        }
        record(isIdle);
        if (!isInteraction) {
          return;
        }
        if (!status.isInactive) {
          updateActivity(time);
          return;
        }
        whenRegistered(() => {
          hooks.addStateLog(
            `addEvent activity in idle session ${current() ? "with" : "without"} recordingStatus for ${info.sessionID}`
          );
          flow.startNext();
        }, "activity waits until the browser is registered");
      };
      if (!status.isBuffering) {
        run();
      } else if (buffered.length > longestBuffer) {
        status.isDisabled = true;
        buffered = [];
        hooks.onBufferOverflow();
      } else {
        buffered.push(run);
        if (isInteraction && !status.isInactive && !status.isDisabled) {
          whenRegistered(
            () => checkBufferedActivity(time),
            "buffered activity waits until the browser is registered"
          );
        }
      }
    },
    confirm,
    current,
    flush,
    follow: flow.follow,
    info,
    /** Whether no other page or tab had a session to join. */
    isNewTab: () => isNewTab,
    links,
    persist,
    /** Hold back the end of a session while the page is being registered. */
    postpone(task: () => void) {
      isPostponing = true;
      try {
        task();
      } finally {
        isPostponing = false;
      }
      const waiting = postponed;
      postponed = undefined;
      if (waiting) {
        hooks.addStateLog("activity that waited is handled");
        waiting();
      }
    },
    setStatus,
    setThreshold,
    share: flow.share,
    /** Begin to record. Events that were captured earlier follow the opening ones. */
    start(opening: () => void, pendingClick?: () => void) {
      if (settings.forceCleanStart) {
        info.clearsIdentifiedUser = true;
      } else {
        flow.follow();
      }
      persist(Date.now());
      startHeartbeat();
      const isFrame = links.some(({ isWaiting }) => isWaiting);
      if (!isFrame) {
        flow.watchTabs();
      }
      for (const link of links) {
        link.onStart();
      }
      flow.startLookback();
      if (pendingClick) {
        buffered.push(pendingClick);
      }
      buffered.unshift(opening);
      if (!isFrame) {
        flush();
      }
    },
    startNext: flow.startNext,
    startSpecific: flow.startSpecific,
    status,
    statusOf,
    /** The session that this one continues, reported once. */
    takePrevious() {
      const taken = previous;
      previous = undefined;
      return taken;
    },
    unload() {
      if (isLive() && !cookies.hasSession()) {
        persist(info.lastActivityTime);
      }
      status.isDisabled = true;
      status.isUnloaded = true;
    },
  };
};
export type Session = ReturnType<typeof createSession>;
