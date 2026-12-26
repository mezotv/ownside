import { later } from "@ownside/core/client";
import { isFlag, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { FrameWatcher, SkipReason } from "./presentation.js";
import { duration, formRoutes } from "./protocol.js";
import { reportFields } from "./reports.js";
import type { Attempt } from "./reports.js";
import type { SchedulerBus } from "./scheduler-bus.js";
import { isVisible, whenVisible } from "./visibility.js";
import type { Wire } from "./wire.js";

const limit = 15_000;

/** Times that a page passes to the one that opens the scheduler. */
export interface HandoffTiming extends Attempt {
  hiddenDuringWait?: boolean | undefined;
  listener?: string | undefined;
  submitToResponseMs: number;
  submittedAt: number;
  warmupWaitMs?: number | undefined;
}
interface ClickableOptions {
  attempt: Attempt;
  bus: SchedulerBus;
  listener: string | undefined;
  signal: AbortSignal;
  timing?: HandoffTiming | undefined;
  wire: Wire;
}

const now = () => performance.now();
/** Measure how long a visitor waits for a scheduler that reacts to clicks. */
export const clickableReport = ({
  attempt,
  bus,
  listener,
  signal: lifetime,
  timing,
  wire,
}: ClickableOptions) => {
  const submittedAt = timing?.submittedAt ?? Date.now();
  const start = now() - (timing ? Math.max(0, Date.now() - submittedAt) : 0);
  const settled = new AbortController();
  const signal = AbortSignal.any([lifetime, settled.signal]);
  let respondedAt = timing ? start + timing.submitToResponseMs : undefined;
  let answer: Attempt = {};
  let warmup = timing?.warmupWaitMs;
  let wasHidden =
    timing?.hiddenDuringWait === true || document.visibilityState === "hidden";
  let frame: HTMLIFrameElement | undefined;
  let isReused = false;
  let isPendingSent = false;
  let availability = "loading";
  let slotsAt: number | undefined;
  let revealedAt: number | undefined;
  let displayedAt: number | undefined;
  let loadedAt: number | undefined;
  let hasSlots: boolean | undefined;

  const since = (time: number | undefined, from: number | undefined = start) =>
    time === undefined || from === undefined
      ? undefined
      : duration(time - from);
  const send = (outcome: string, more: Fields = {}, clickableAt?: number) => {
    wire.report(formRoutes.clickable, {
      ...more,
      availability_state: availability,
      display_mode: timing ? "landing" : "embed",
      frame_reused: isReused,
      hidden_during_wait: wasHidden || undefined,
      listener,
      load_before_ready:
        loadedAt === undefined
          ? undefined
          : clickableAt === undefined || loadedAt <= clickableAt,
      message_rejections: frame ? bus.refusals(frame) : undefined,
      outcome,

      response_to_clickable_ms: respondedAt && since(clickableAt, respondedAt),
      slots_ready_to_reveal_ms: slotsAt && since(revealedAt, slotsAt),
      submit_to_clickable_ms: since(clickableAt),
      submit_to_host_reveal_ms: since(revealedAt),
      submit_to_load_ms: since(loadedAt),
      submit_to_response_ms: since(respondedAt),
      submit_to_slots_ready_ms: since(slotsAt),
      waited_ms: outcome === "clickable" ? undefined : since(now()),
      warmup_wait_ms: warmup,
      ...reportFields({ ...attempt, ...timing, ...answer }),
    });
  };
  const finish = (...details: Parameters<typeof send>) => {
    if (!signal.aborted) {
      send(...details);
      settled.abort();
    }
  };
  const sendPending = () => {
    if (wasHidden && !isPendingSent && frame && !signal.aborted) {
      isPendingSent = true;
      send("pending");
    }
  };
  const isReady = () => slotsAt !== undefined && revealedAt !== undefined;
  const complete = () => {
    const clickableAt = Math.max(slotsAt ?? 0, revealedAt ?? 0);
    finish("clickable", { signal: "slots_ready" }, clickableAt);
  };
  const reveal = () => {
    if (frame) {
      whenVisible(signal, frame, () => {
        revealedAt ??= now();
        if (isReady()) {
          complete();
        }
      });
    }
  };
  const check = () => {
    if (frame && isReady()) {
      if (isVisible(frame)) {
        complete();
      } else {
        reveal();
      }
    }
  };
  const giveUp = (reason: string) => {
    const isShown =
      frame &&
      isVisible(frame) &&
      displayedAt !== undefined &&
      hasSlots !== false;
    if (isShown && revealedAt !== undefined) {
      const clickableAt = Math.max(displayedAt ?? 0, revealedAt);
      finish("clickable", { signal: "displayed" }, clickableAt);
      return;
    }
    let cause = reason;
    if (reason === "timeout" && hasSlots === false) {
      if (availability === "error") {
        cause = "frame_failed";
      } else if (availability === "empty") {
        cause = "no_slots";
      }
    }
    finish("not_clickable", { not_clickable_reason: cause });
  };
  document.addEventListener(
    "visibilitychange",
    () => {
      wasHidden ||= document.visibilityState === "hidden";
      sendPending();
    },
    { signal }
  );

  const watch = (opened: HTMLIFrameElement, wasUsed: boolean) => {
    if (frame || signal.aborted) {
      return;
    }
    frame = opened;
    isReused = wasUsed;
    bus.describe(opened, {
      executionId: answer.workflowExecutionId ?? timing?.workflowExecutionId,
    });
    const scope = { frame: opened, signal };
    bus.listen(
      "slots_ready",
      () => {
        availability = "ready";
        slotsAt ??= now();
        check();
      },
      { ...scope, isEager: true }
    );
    bus.listen(
      "displayed",
      ({ availabilityState, slotsReady }) => {
        availability = textOf(availabilityState) ?? availability;
        displayedAt ??= now();
        hasSlots = isFlag(slotsReady) ? slotsReady : undefined;
      },
      scope
    );
    bus.listen(
      "availability_changed",
      ({ availabilityState }) => {
        availability = String(availabilityState);
      },
      scope
    );
    bus.listen("closed", () => giveUp("closed"), scope);
    opened.addEventListener("load", () => (loadedAt ??= now()), { signal });
    opened.addEventListener(
      "error",
      () => finish("not_clickable", { not_clickable_reason: "frame_failed" }),
      { signal }
    );
    window.addEventListener(
      "pagehide",
      ({ persisted }) => {
        if (!persisted) {
          giveUp("unloaded");
        }
      },
      { signal }
    );
    later(signal, limit, () =>
      giveUp(opened.isConnected ? "timeout" : "closed")
    );
    sendPending();
  };
  const watcher: FrameWatcher = {
    closed: (reason) => {
      if (frame) {
        giveUp(reason);
      }
    },
    mounted: watch,
    revealed: reveal,
    skipped: (reason) => finish("excluded", { exclusion_reason: reason }),
  };
  return {
    answered(meta: Attempt) {
      if (respondedAt === undefined) {
        respondedAt = now();
        answer = meta;
      }
    },
    /** Stop measuring. A scheduler that should have opened is reported. */
    dispose(reason?: SkipReason) {
      if (frame || signal.aborted) {
        return;
      }
      if (reason || answer.handoffType === "display_scheduler") {
        finish("excluded", { exclusion_reason: reason ?? "mount_failed" });
      }
      settled.abort();
    },
    timing: (): HandoffTiming => ({
      ...attempt,
      ...answer,
      hiddenDuringWait: wasHidden || undefined,
      listener,
      submitToResponseMs: duration((respondedAt ?? now()) - start),
      submittedAt,
      warmupWaitMs: warmup,
    }),
    warmedUp(waited: number) {
      warmup = duration(waited);
    },
    watcher,
  };
};
export type ClickableReport = ReturnType<typeof clickableReport>;
