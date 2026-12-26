import { every, later } from "@ownside/core/client";
import { observeRoutes } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields } from "@ownside/core/values";
import { EventType } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";
import { record } from "@ownside/replay/record";
import type { Recording, RecordOptions } from "@ownside/replay/record";

export interface ReplayOptions extends Pick<
  RecordOptions,
  | "blockClass"
  | "blockSelector"
  | "collectFonts"
  | "ignoreClass"
  | "ignoreSelector"
  | "maskAllInputs"
  | "maskInputOptions"
  | "maskTextClass"
  | "sampling"
  | "slimDOM"
> {
  /** The longest time that events wait, in ms. Defaults to 5000, and at least 1000. */
  batchInterval?: number;
  /** Send after this many events. Defaults to 250. */
  batchSize?: number;
  /** Mask the text of elements that match any of these selectors. */
  maskTextSelectors?: string[];
  /** The share of sessions to record, from 0 to 100. Defaults to all. */
  sampleRate?: number;
}

export type Recorder = (
  options: RecordOptions
) => Pick<Recording, "flush" | "snapshot" | "stop">;
export interface ReplayPage {
  /** Where the batches go. */
  address: string;
  /**
   * How long a page may still show an excluded route after leaving it, in ms.
   * Recording starts again after this.
   */
  leaveDelay: number;
  /** Starts the recorder. */
  recorder?: Recorder;
  signalMask: () => number;
  track: (work: Promise<void>) => void;
  /** The address to report for the current page, or undefined on an excluded route. */
  url: () => string | undefined;
}

interface Batch {
  _bsm: number;
  events: ReplayEvent[];
  metadata: {
    language: string;
    pageUrl: string;
    viewportHeight: number;
    viewportWidth: number;
  };
  userId: string;
}

export const sampleKey = "rybbit-replay-sampled";
const snapshotInterval = 10_000;
/** Browsers limit all keepalive requests of a page to 64 KB together. */
const keepaliveLimit = 48 * 1024;
const temporaryFailures = new Set([408, 429, 502, 503, 504]);

const defaults = {
  blockClass: "rr-block",
  checkoutEveryNms: 60_000,
  checkoutEveryNth: 500,
  collectFonts: true,
  ignoreClass: "rr-ignore",
  maskAllInputs: true,
  maskInputOptions: { email: true, password: true },
  maskTextClass: "rr-mask",
  recordCanvas: false,
  sampling: {
    input: "last",
    media: 800,
    mouseInteraction: {
      ContextMenu: false,
      MouseDown: false,
      MouseUp: false,
      TouchEnd: false,
      TouchStart: false,
    },
    mousemove: false,
    scroll: 500,
  },
  slimDOM: {
    comment: true,
    headFavicon: true,
    headMeta: true,
    headWhitespace: true,
    script: false,
  },
} satisfies Partial<RecordOptions>;

/** Decide once for each browser session whether to record it. */
const isSampled = (rate: number) => {
  if (rate >= 100 || rate <= 0) {
    return rate > 0;
  }
  const stored = readStorage("sessionStorage", sampleKey);
  if (stored !== null) {
    return stored === "1";
  }
  const chosen = Math.random() * 100 < rate;
  writeStorage("sessionStorage", sampleKey, chosen ? "1" : "0");
  return chosen;
};

/** Record the session and deliver it in batches. */
export const createReplay = (
  signal: AbortSignal,
  { batchInterval = 5000, batchSize = 250, ...options }: ReplayOptions,
  { address, leaveDelay, recorder = record, signalMask, track, url }: ReplayPage
) => {
  const { maskTextSelectors, sampleRate = 100, ...settings } = options;
  const sampled = isSampled(sampleRate);
  /** Identifies the recording whose events count. */
  let accepted: symbol | undefined;
  let buffer: ReplayEvent[] = [];
  let cancelResume: (() => void) | undefined;
  let cancelSnapshot: (() => void) | undefined;
  let failed: Batch[] = [];
  let inFlight = 0;
  let recording: ReturnType<Recorder> | undefined;
  let isExcluded = false;
  let isWanted = false;
  /** The last address outside the excluded routes. */
  let shown = "";
  let snapshotAt = -Infinity;
  let stopTimer: (() => void) | undefined;
  let stoppedByServer = false;
  let user = "";

  const post = async (batch: Batch) => {
    const body = JSON.stringify(batch);
    const { size } = new Blob([body]);
    const keepalive = inFlight + size <= keepaliveLimit;
    inFlight += keepalive ? size : 0;
    try {
      const response = await fetch(address, {
        body,
        headers: { "Content-Type": "application/json" },
        keepalive,
        method: "POST",
        mode: "cors",
        signal,
      });
      if (temporaryFailures.has(response.status)) {
        throw new Error(`Rybbit answered with status ${response.status}`);
      }
      return response.ok ? parseFields(await response.text()) : undefined;
    } finally {
      inFlight -= keepalive ? size : 0;
    }
  };
  const retryLater = (batch: Batch) => {
    const last = failed.at(-1);
    if (
      last?.userId === batch.userId &&
      JSON.stringify(last.metadata) === JSON.stringify(batch.metadata)
    ) {
      last.events.push(...batch.events);
    } else {
      failed.push(batch);
    }
  };
  const halt = () => {
    recording?.stop();
    accepted = undefined;
    recording = undefined;
    stopTimer?.();
    cancelSnapshot?.();
    cancelSnapshot = undefined;
  };
  const describeBuffer = (): Batch => ({
    _bsm: signalMask(),
    events: buffer,
    metadata: {
      language: navigator.language,
      pageUrl: shown,
      viewportHeight: screen.height,
      viewportWidth: screen.width,
    },
    userId: user,
  });
  /**
   * Look at the current route. On an excluded one, stop at once and drop changes that
   * the recorder has not delivered yet. Earlier events wait until the visitor leaves.
   */
  const isAllowed = () => {
    const current = url();
    if (current !== undefined) {
      shown = current;
      return true;
    }
    isExcluded = true;
    accepted = undefined;
    cancelResume?.();
    cancelResume = undefined;
    if (buffer.length) {
      retryLater(describeBuffer());
      buffer = [];
    }
    halt();
    return false;
  };
  const discard = () => {
    cancelResume?.();
    halt();
    buffer = [];
    failed = [];
  };

  const deliver = async (batch: Batch) => {
    let reply: Awaited<ReturnType<typeof post>>;
    try {
      reply = await post(batch);
    } catch {
      if (!stoppedByServer && !signal.aborted) {
        retryLater(batch);
      }
      return;
    }
    if (reply?.stopRecording) {
      stoppedByServer = true;
      discard();
    } else if (reply?.takeFullSnapshot) {
      // oxlint-disable-next-line no-use-before-define
      takeSnapshot();
    } else if (
      batch.events.some(({ type }) => type === EventType.FullSnapshot)
    ) {
      cancelSnapshot?.();
      cancelSnapshot = undefined;
    }
  };
  const sendBuffer = () => {
    if (!isAllowed()) {
      return;
    }
    const batches = failed;
    failed = [];
    if (buffer.length) {
      batches.push(describeBuffer());
      buffer = [];
    }
    for (const batch of batches) {
      track(deliver(batch));
    }
  };
  const flush = () => {
    if (isAllowed()) {
      recording?.flush();
      sendBuffer();
    }
  };
  /** The server asks for a snapshot when it has lost the beginning of a recording. */
  const takeSnapshot = () => {
    const wait = snapshotAt + snapshotInterval - Date.now();
    if (!recording) {
      return;
    }
    if (wait > 0) {
      cancelSnapshot ??= later(signal, wait, () => {
        cancelSnapshot = undefined;
        takeSnapshot();
      });
      return;
    }
    snapshotAt = Date.now();
    flush();
    recording?.snapshot();
    flush();
  };

  const begin = () => {
    if (!isAllowed()) {
      return;
    }
    isExcluded = false;
    const own = Symbol("recording");
    accepted = own;
    recording = recorder({
      ...defaults,
      ...settings,
      emit(event) {
        // An address can change before the page says so.
        if (accepted !== own || !isAllowed()) {
          return;
        }
        buffer.push(
          event.type === EventType.Meta
            ? { ...event, data: { ...event.data, href: shown } }
            : event
        );
        if (buffer.length >= Math.max(1, batchSize)) {
          sendBuffer();
        }
      },
      ...(maskTextSelectors?.length && {
        maskTextSelector: maskTextSelectors.join(", "),
      }),
    });
    stopTimer = every(signal, Math.max(1000, batchInterval), () => {
      if (buffer.length || failed.length) {
        flush();
      }
    });
  };
  const start = () => {
    isWanted = true;
    if (!sampled || stoppedByServer || recording || signal.aborted) {
      return;
    }
    if (isAllowed() && isExcluded) {
      // The page may still show the excluded route, and the first snapshot copies it all.
      cancelResume?.();
      cancelResume = later(signal, leaveDelay, begin);
    } else {
      begin();
    }
  };
  observeRoutes(signal, ["push", "replace", "pop", "hash"], () => {
    if (isAllowed() && isExcluded && isWanted) {
      start();
    }
  });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    },
    { signal }
  );
  window.addEventListener("pagehide", flush, { signal });
  signal.addEventListener("abort", discard);

  return {
    get active() {
      return recording !== undefined;
    },
    flush,
    setUser(id: string) {
      if (id !== user) {
        flush();
        user = id;
      }
    },
    start,
    stop() {
      isWanted = false;
      cancelResume?.();
      cancelResume = undefined;
      if (isAllowed() && recording) {
        halt();
        flush();
      }
    },
  };
};
export type Replay = ReturnType<typeof createReplay>;
