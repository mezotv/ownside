import type { Fields } from "@ownside/core/values";
import { canCompress } from "@ownside/replay/compress";
import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";
import { record } from "@ownside/replay/record";
import type { Recording } from "@ownside/replay/record";

import { cleanAddress, hashPath, isSkippedPage } from "../addresses.js";
import { readPause } from "../delivery.js";
import type { DatabuddyOptions } from "../options.js";
import { whenActivated } from "../pages.js";
import { createCleaner, recordingRules } from "./privacy.js";
import { observeShare } from "./share.js";
import { createThrottle } from "./throttle.js";
import { createUploads, refusalKey } from "./uploads.js";
import type { EndReason, Uploads } from "./uploads.js";

export interface ReplayOptions {
  /** Hide all text. Set to false to record text outside of form fields. Defaults to true. */
  maskText?: boolean;
  /** Record the frames of this site too. Defaults to false. */
  recordIframes?: boolean;
}
export type ReplayState =
  | EndReason
  | "bot"
  | "idle"
  | "missing_identity"
  | "page_too_large"
  | "recording"
  | "starting"
  | "stopped"
  | "unsupported"
  | "waiting";

export interface ReplayHost {
  apiUrl: string;
  ids: () => {
    anonymousId?: string | undefined;
    sessionId?: string | undefined;
  };
  isAllowed: () => boolean;
  isBot: boolean;
  isDisabled: () => boolean;
  options: DatabuddyOptions;
  /** Note activity, or only look whether the session has ended. */
  refresh: (isActive: boolean) => void;
}

const idleLimit = 5 * 60 * 1000;
const largestPage = 20_000;
const startLimit = 2000;
const scrollWindow = 1000;
const modifiers = new Set(
  "Alt AltGraph CapsLock Control Fn Meta NumLock OS Shift".split(" ")
);
const scrollKeys = new Set([
  " ",
  ..."ArrowDown ArrowLeft ArrowRight ArrowUp End Home PageDown PageUp".split(
    " "
  ),
]);
const starters = [
  "click",
  "input",
  "keydown",
  "pointerdown",
  "scroll",
  "touchstart",
  "wheel",
];
const activity = ["pointerdown", "keydown", "touchstart", "wheel"];

/** Run when the browser has time, but within two seconds. */
const whenIdle = (task: () => void) => {
  if ("requestIdleCallback" in window) {
    requestIdleCallback(task, { timeout: startLimit });
  } else {
    setTimeout(task, 0);
  }
};
const isInteraction = ({ data, type }: ReplayEvent) =>
  type === EventType.IncrementalSnapshot &&
  ((data.source === IncrementalSource.MouseInteraction && data.type === 2) ||
    (data.source === IncrementalSource.Input && data.userTriggered === true));

/** Record from the first interaction until the signal aborts or a limit is reached. */
const createRecorder = (
  host: ReplayHost,
  onState: (state: ReplayState) => void,
  sessionId: string,
  isRecordingAllowed: () => boolean,
  rules: ReplayOptions
) => {
  const { apiUrl, options } = host;
  const { clientId, maskPatterns, trackHashChanges = false } = options;
  const controller = new AbortController();
  const { signal } = controller;
  const clean = createCleaner(maskPatterns);
  const excluded = new Set<string>();
  let activeAt = Date.now();
  let endState: ReplayState | undefined;
  let hasLeft = false;
  let hasMarked = false;
  let isIdle = false;
  let recording: Recording | undefined;
  let wasExcluded = false;

  const path = () =>
    cleanAddress(location.pathname + location.hash, {
      keepHash: trackHashChanges,
      patterns: maskPatterns,
    });
  const readRoute = () =>
    location.pathname +
    (trackHashChanges ? `#${hashPath(location.hash) ?? ""}` : "");
  let route = readRoute();
  const isPageExcluded = () =>
    isSkippedPage(location, options) || excluded.has(path());
  const showState = (state?: ReplayState) => {
    endState = state ?? endState;
    onState(endState ?? (isIdle ? "idle" : "recording"));
  };
  const stopRecording = () => {
    const current = recording;
    recording = undefined;
    current?.flushInputs();
    current?.stop();
  };
  const throttle = createThrottle(() => {
    // oxlint-disable-next-line no-use-before-define
    uploads.end("backlog_limit");
    stopRecording();
    showState("backlog_limit");
  });
  const releaseHeld = () => {
    const held = throttle.take(Date.now());
    if (held) {
      // oxlint-disable-next-line no-use-before-define
      uploads.add(held);
    }
  };
  const halt = (state: ReplayState) => {
    showState(state);
    controller.abort();
  };
  const isFit = () => {
    const isSmall = document.querySelectorAll("*").length <= largestPage;
    if (!isSmall) {
      // oxlint-disable-next-line no-use-before-define
      uploads.end("event_too_large");
      stopRecording();
      showState("page_too_large");
    }
    return isSmall;
  };

  /** Follow pages that the site or Databuddy excludes from recordings. */
  const checkPage = () => {
    const isExcluded = isPageExcluded();
    const isBack = wasExcluded && !isExcluded;
    if (isBack) {
      stopRecording();
      queueMicrotask(() => {
        // oxlint-disable-next-line no-use-before-define
        if (!recording && !uploads.hasEnded && !isIdle && !isPageExcluded()) {
          // oxlint-disable-next-line no-use-before-define
          startRecording();
        }
      });
    }
    wasExcluded = isExcluded;
    return !isExcluded && !isBack;
  };
  const emit = (event: ReplayEvent) => {
    // oxlint-disable-next-line no-use-before-define
    if (signal.aborted || uploads.hasEnded || isIdle || !checkPage()) {
      return;
    }
    clean(event);
    if (event.type === EventType.Meta) {
      route = readRoute();
    } else if (readRoute() !== route) {
      route = readRoute();
      const { innerHeight: height, innerWidth: width } = window;
      // oxlint-disable-next-line no-use-before-define
      uploads.add(
        clean({
          data: { height, href: location.href, width },
          timestamp: event.timestamp,
          type: EventType.Meta,
        })
      );
    }
    if (isInteraction(event)) {
      releaseHeld();
    }
    if (event.type === EventType.FullSnapshot) {
      throttle.reset();
    }
    if (!throttle.accept(event)) {
      return;
    }
    // oxlint-disable-next-line no-use-before-define
    uploads.add(event);
    if (event.type === EventType.FullSnapshot && !hasMarked) {
      hasMarked = true;
      // oxlint-disable-next-line no-use-before-define
      uploads.add({
        data: { payload: null, tag: "databuddy:replay-start" },
        timestamp: event.timestamp,
        type: EventType.Custom,
      });
    }
  };
  const startRecording = () => {
    if (recording || signal.aborted || !isFit()) {
      return;
    }
    showState();
    const begin = () => {
      const current = record({
        ...recordingRules({ ...rules, maskPatterns }),
        emit,
        onError: () => {
          // oxlint-disable-next-line no-use-before-define
          uploads.end("recorder_failed");
          stopRecording();
          showState("recorder_failed");
        },
        sampling: {
          input: "last",
          mouseInteraction: { TouchEnd: false, TouchStart: false },
          mousemove: 50,
          mousemoveCallback: 500,
        },
        userTriggeredOnInput: true,
      });
      // oxlint-disable-next-line no-use-before-define
      if (signal.aborted || uploads.hasEnded) {
        current.stop();
      } else {
        recording = current;
      }
    };
    if (document.readyState === "loading" && !document.body) {
      window.addEventListener("load", begin, { once: true, signal });
    } else {
      begin();
    }
  };
  const uploads: Uploads = createUploads(
    signal,
    {
      anonymousId: () => host.ids().anonymousId,
      apiUrl,
      clientId,
      exclude(excludedPath) {
        excluded.add(excludedPath);
        throttle.reset();
        wasExcluded = true;
        checkPage();
      },
      isAllowed: () => !hasLeft && isRecordingAllowed(),
      isAway: () => isIdle || document.visibilityState === "hidden",
      onEnd(reason) {
        stopRecording();
        throttle.reset();
        showState(reason);
      },
      onHalt: halt,
      onPump() {
        const now = Date.now();
        if (!isIdle && !uploads.hasEnded && now - activeAt > idleLimit) {
          isIdle = true;
          showState();
        }
        checkPage();
        releaseHeld();
        throttle.prune(now);
        host.refresh(false);
      },
      onRestart() {
        stopRecording();
        throttle.reset();
        endState = undefined;
        isIdle = Date.now() - activeAt > idleLimit;
        if (isIdle) {
          showState();
        } else {
          startRecording();
        }
      },
      path,
    },
    sessionId
  );

  const noteActivity = ({ isTrusted }: Event) => {
    if (!isTrusted || signal.aborted || uploads.hasEnded) {
      return;
    }
    if (!isRecordingAllowed()) {
      return;
    }
    activeAt = Date.now();
    checkPage();
    host.refresh(true);
    if (isIdle) {
      isIdle = false;
      if (recording) {
        recording.snapshot();
      } else if (!uploads.hasEnded) {
        startRecording();
      }
    }
    showState();
  };
  for (const type of activity) {
    window.addEventListener(type, noteActivity, {
      capture: true,
      passive: true,
      signal,
    });
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      const isHidden = document.visibilityState === "hidden";
      const canSend = isHidden && !hasLeft && !uploads.hasEnded;
      if (canSend && isRecordingAllowed()) {
        recording?.flushInputs();
        recording?.flush();
        releaseHeld();
        uploads.sendLast("page_exit", true);
      }
      uploads.pump();
    },
    { signal }
  );
  window.addEventListener(
    "pagehide",
    () => {
      if (hasLeft || !isRecordingAllowed()) {
        return;
      }
      stopRecording();
      releaseHeld();
      hasLeft = true;
      uploads.end("page_exit");
      showState(endState ?? "page_exit");
      uploads.sendLast("page_exit", false);
    },
    { signal }
  );
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted && hasLeft) {
        hasLeft = false;
        uploads.pump();
      }
    },
    { signal }
  );
  observeShare(signal, () => {
    recording?.custom("databuddy:share", null);
  });
  signal.addEventListener("abort", () => {
    stopRecording();
    throttle.reset();
  });
  startRecording();

  return {
    get hasRecorded() {
      return uploads.hasRecorded;
    },
    signal,
    stop(state: ReplayState = "stopped") {
      if (!signal.aborted) {
        halt(state);
      }
    },
    switchSession(id: string, isNewVisitor: boolean) {
      stopRecording();
      uploads.switchSession(id, isNewVisitor);
    },
  };
};
type Recorder = ReturnType<typeof createRecorder>;

/** Wait for the visitor's first interaction, then record their session. */
export const createReplay = (
  signal: AbortSignal,
  host: ReplayHost,
  rules: ReplayOptions = {}
) => {
  const { clientId } = host.options;
  let current: Recorder | undefined;
  let isAcknowledged = false;
  let state: ReplayState | undefined;
  let waiting: AbortController | undefined;

  const isRecordingAllowed = () => {
    if (signal.aborted || !host.isAllowed()) {
      // oxlint-disable-next-line no-use-before-define
      suspend();
      return false;
    }
    if (host.isDisabled()) {
      // oxlint-disable-next-line no-use-before-define
      suspend();
      // oxlint-disable-next-line no-use-before-define
      arm();
      return false;
    }
    return true;
  };
  const start = () => {
    const { signal: isWaiting } = waiting ?? {};
    if (!isWaiting || isWaiting.aborted || current) {
      return;
    }
    waiting?.abort();
    const isBlocked = !host.isAllowed() || host.isDisabled();
    if (isBlocked || isSkippedPage(location, host.options)) {
      // oxlint-disable-next-line no-use-before-define
      arm();
      return;
    }
    const { sessionId } = host.ids();
    if (!canCompress()) {
      state = "unsupported";
    } else if (host.isBot) {
      state = "bot";
    } else if (!sessionId) {
      state = "missing_identity";
    } else if (readPause(refusalKey(clientId), sessionId)) {
      state = "stopped";
    } else {
      state = "starting";
      current = createRecorder(
        host,
        (next) => {
          state = next;
        },
        sessionId,
        isRecordingAllowed,
        rules
      );
    }
  };
  const arm = () => {
    if (signal.aborted || current) {
      return;
    }
    waiting?.abort();
    waiting = new AbortController();
    const round = AbortSignal.any([signal, waiting.signal]);
    isAcknowledged = false;
    state = "waiting";
    let isPlanned = false;
    let scrollIntentAt = Number.NEGATIVE_INFINITY;
    const startSoon = () => {
      if (!isPlanned) {
        isPlanned = true;
        whenIdle(() => {
          if (!round.aborted) {
            start();
          }
        });
      }
    };
    const onEvent = (event: Event) => {
      if (!event.isTrusted) {
        return;
      }
      const now = performance.now();
      const key = event instanceof KeyboardEvent ? event.key : undefined;
      const isIntent =
        event.type === "wheel" ||
        event.type === "pointerdown" ||
        (key !== undefined && scrollKeys.has(key));
      if (event.type === "click" || event.type === "input") {
        start();
      } else if (isIntent) {
        scrollIntentAt = now;
      } else if (
        !(key !== undefined && modifiers.has(key)) &&
        (event.type !== "scroll" || now - scrollIntentAt <= scrollWindow)
      ) {
        startSoon();
      }
    };
    for (const type of starters) {
      window.addEventListener(type, onEvent, {
        capture: true,
        passive: true,
        signal: round,
      });
    }
  };
  const suspend = () => {
    const recorder = current;
    isAcknowledged ||= recorder?.hasRecorded ?? false;
    current = undefined;
    waiting?.abort();
    recorder?.stop();
    state = undefined;
  };

  whenActivated(signal, arm);
  signal.addEventListener("abort", suspend);
  return {
    arm,
    onSession(isNewVisitor: boolean) {
      const { sessionId } = host.ids();
      if (sessionId) {
        current?.switchSession(sessionId, isNewVisitor);
      }
    },
    status: (): Fields | undefined =>
      state && {
        state,
        uploadAcknowledged: current?.hasRecorded ?? isAcknowledged,
      },
    /** Stop for good. */
    stop() {
      suspend();
      state = "stopped";
    },
    suspend,
  };
};
export type Replay = ReturnType<typeof createReplay>;
export type ReplayPlugin = (signal: AbortSignal, host: ReplayHost) => Replay;
