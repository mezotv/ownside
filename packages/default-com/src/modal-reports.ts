import type { LoaderFacts, LoaderLease, LoaderManager } from "./loader.js";
import { duration, formRoutes } from "./protocol.js";
import { reportFields } from "./reports.js";
import type { Attempt } from "./reports.js";
import { eachFrame } from "./visibility.js";
import type { Wire } from "./wire.js";

const longestCode = 80;
const highest = 10_000;

/** What happened to a loading screen. */
export interface ModalEvent {
  attempt: Attempt;
  elapsedMs: number;
  /** Whether an answer said what happened to the submission. */
  hasReceipt?: boolean | undefined;
  /** The scheduler came after the visitor had seen a message. */
  isLate?: boolean | undefined;
  outcome: string;
  reason: string;
  receipt?: string | undefined;
  skipReason?: string | undefined;
  workflowError?: string | undefined;
}

/** Report loading screens. A message is reported once the visitor can see it. */
export const modalReporter = (
  wire: Wire,
  loaders: LoaderManager,
  lifetime: AbortSignal
) => {
  const open = new WeakMap<HTMLElement, () => void>();
  const send = (
    event: ModalEvent,
    facts?: Partial<LoaderFacts>,
    at = Date.now()
  ) => {
    const { attempt, elapsedMs } = event;
    const { containerHeight, displayMode, error, font } = facts ?? {};
    wire.report(formRoutes.loadingModal, {
      container_height_px:
        containerHeight === undefined
          ? undefined
          : Math.min(highest, Math.max(0, containerHeight)),
      display_mode: displayMode,
      elapsed_ms: duration(elapsedMs),
      error_upgraded: error?.isUpgraded,
      error_variant: error?.kind,
      font_load: font,
      form_submission_request_id: attempt.requestId,
      handoff_type: attempt.handoffType?.slice(0, longestCode),
      mounted_loader_count: facts?.mounted ?? loaders.count,
      outcome: event.outcome,
      reason: event.reason,
      receipt_field_present: event.hasReceipt,
      scheduler_arrived_late: event.isLate,
      submission_receipt_outcome: event.receipt,
      submission_skip_reason: event.skipReason,
      submit_to_error_ms:
        error && duration(elapsedMs - Math.max(0, at - error.shownAt)),
      workflow_error_code: event.workflowError?.slice(0, longestCode),
      ...reportFields(attempt),
    });
  };
  const sendWhenSeen = (event: ModalEvent, lease: LoaderLease) => {
    const at = Date.now();
    const watch = new AbortController();
    const signal = AbortSignal.any([lifetime, watch.signal]);
    let isSent = false;
    const deliver = () => {
      if (!isSent) {
        isSent = true;
        send(event, lease.facts(), at);
      }
    };
    const stop = () => {
      deliver();
      watch.abort();
    };
    window.addEventListener("pagehide", stop, { signal });
    lease.cover.onInvalid(signal, stop);
    const show = () => {
      open.get(lease.root)?.();
      open.set(lease.root, stop);
      deliver();
      lease.onMoved(signal, () => {
        send(
          {
            ...event,
            elapsedMs: event.elapsedMs + Math.max(0, Date.now() - at),
            outcome: "presentation_updated",
            reason: "layout_changed",
          },
          lease.facts()
        );
      });
    };
    if (document.visibilityState === "hidden") {
      show();
      return;
    }
    let count = 0;
    eachFrame(signal, () => {
      count += 1;
      if (count > 1) {
        show();
      }
      return count > 1;
    });
  };
  return {
    /** Report the screen of a submission, or a submission without one. */
    report(event: ModalEvent, lease?: LoaderLease) {
      if (lease?.isShowingError) {
        sendWhenSeen(event, lease);
      } else {
        send(event, lease?.facts());
      }
    },
    /** Report with facts from before the screen changed. */
    send,
  };
};
export type ModalReporter = ReturnType<typeof modalReporter>;
