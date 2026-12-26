import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { clickableReport } from "./clickable.js";
import { visitorSource } from "./context.js";
import type { Visit } from "./context.js";
import type { Handoffs } from "./handoff.js";
import type { Mode } from "./loader-theme.js";
import type { LoaderFacts, LoaderManager } from "./loader.js";
import type { ModalReporter } from "./modal-reports.js";
import { failureOf, judge } from "./outcomes.js";
import type { Failure } from "./outcomes.js";
import type { Cover } from "./presentation.js";
import type { Attempt } from "./reports.js";
import type { SchedulerBus } from "./scheduler-bus.js";
import { executionOf } from "./scheduler-links.js";
import type { Schedulers } from "./scheduler.js";
import { deliver } from "./submission.js";
import type { Warmups } from "./warmup.js";
import type { Submitted } from "./wire.js";

interface ConcludeOptions {
  failure?: Failure | undefined;
  /** The visitor saw no screen, so the report says only what went wrong. */
  isSilent?: boolean;
}
/** Everything that a submission needs from its client. */
export interface SubmitterContext {
  bus: SchedulerBus;
  canRepeat: () => boolean;
  handoffs: Handoffs;
  /** Whether the visitor's ID comes from the client that also counts page views. */
  isPixel: boolean;
  loaders: LoaderManager;
  reject: (reason: string) => void;
  reports: ModalReporter;
  schedulers: Schedulers;
  signal: AbortSignal;
  visit: Visit;
  warmups: Warmups;
}
interface JobOptions {
  attempt: Attempt;
  hasLease: boolean;
  /** Whether the time until a scheduler opens is reported. */
  isMeasured: boolean;
  /** Whether the visitor sees progress. */
  isShown: boolean;
  listener: string;
  look?: Mode | undefined;
  target?: HTMLElement | undefined;
}

const handoffType = (answer: Submitted | null) => {
  const { handoff } = fieldsOf(answer?.body?.workflow);
  return textOf(fieldsOf(handoff).type);
};
export const answerFacts = (answer: Submitted | null): Attempt => ({
  handoffType: handoffType(answer),
  requestId: answer?.requestId,
  serverTiming: answer?.serverTiming,
  workflowExecutionId: executionOf(answer?.body?.workflow),
});

/** Follow one submission from its request to what the visitor sees afterwards. */
export const startJob = (
  {
    bus,
    canRepeat,
    isPixel,
    loaders,
    reports,
    signal,
    visit,
  }: SubmitterContext,
  { attempt, hasLease, isMeasured, isShown, listener, look, target }: JobOptions
) => {
  const { wire } = visit;
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  let isPending = false;
  let hasTimedOut = false;
  let facts: Attempt = {};
  const about = () => ({
    attempt: { ...attempt, ...facts },
    elapsedMs: elapsed(),
  });

  const lease = hasLease
    ? loaders.open({ isShown, ...(look && { mode: look }), target })
    : undefined;
  lease?.listen({
    dismissed(reason: string, shown: LoaderFacts) {
      const event = { attempt, elapsedMs: elapsed(), outcome: "dismissed" };
      reports.send({ ...event, reason }, shown);
    },
    timedOut(elapsedMs: number) {
      if (!isPending) {
        hasTimedOut = true;
        reports.report(
          {
            attempt,
            elapsedMs,
            outcome: "pixel_safety_timeout",
            reason: "safety_timeout",
            receipt: "no_response",
          },
          lease
        );
      }
    },
  });
  const clickable = isMeasured
    ? clickableReport({ attempt, bus, listener, signal, wire })
    : undefined;

  /** End the loading screen. Returns whether the visitor sees a change. */
  const conclude = (
    answer: Submitted | null | undefined,
    { failure, isSilent = false }: ConcludeOptions = {}
  ) => {
    const { isFailed, message, ...verdict } = judge(answer?.body, failure);
    const hasReceipt =
      answer && !answer.isRefused
        ? answer.body?.submission !== undefined
        : undefined;
    const event = { ...about(), ...verdict, hasReceipt };
    if (!lease) {
      return false;
    }
    if (isSilent) {
      lease.release();
      reports.send(event, { displayMode: "hidden_loader" });
      return false;
    }
    const isApplied = isFailed
      ? lease.fail(message)
      : lease.release().wasRemoved;
    if (
      (isApplied || (isFailed && lease.isShowingError)) &&
      (isFailed || isShown)
    ) {
      reports.report(event, lease);
    }
    return isApplied;
  };
  const reportLate = (workflowError: string | undefined) => {
    reports.send({
      ...about(),
      isLate: facts.handoffType === "display_scheduler",
      outcome: "late_handoff",
      reason: "handoff_after_timeout",
      workflowError,
    });
  };
  return {
    clickable,
    conclude,
    /** The screen that a scheduler or another page replaces. */
    cover(workflowError: string | undefined): Cover | undefined {
      return (
        lease && {
          ...lease.cover,
          lift() {
            const result = lease.cover.lift();
            if (result.wasRemoved && result.wasShowingError) {
              reportLate(workflowError);
            }
            return result;
          },
        }
      );
    },
    elapsed,
    /** Default was still working when the time was over. */
    exhausted(answer: Submitted | null) {
      facts = answerFacts(answer);
      if (hasTimedOut) {
        lease?.fail("timeout");
        return;
      }
      conclude(answer, { failure: "pending_exhausted" });
    },
    get facts() {
      return facts;
    },
    lease,
    async send(payload: Fields) {
      const answer = await deliver(payload, {
        canRepeat,
        progressed(progress) {
          ({ isPending } = progress);
          attempt.polls = progress.polls;
          attempt.retries = progress.retries;
        },
        signal,
        submissionId: attempt.submissionId,
        wire,
      });
      facts = answerFacts(answer);
      return answer;
    },
    /** Note an answer that comes after the visitor closed the screen. */
    superseded(answer: Submitted | null, failure = failureOf(answer)) {
      const state = lease?.state;
      if (state !== "dismissed" && state !== "superseded") {
        return false;
      }
      const verdict = judge(answer?.body, failure);
      const isLate = handoffType(answer) === "display_scheduler";
      const reason = isLate ? "handoff_after_timeout" : verdict.reason;
      const isDismissed = state === "dismissed";
      reports.send({
        ...about(),
        hasReceipt:
          answer && !answer.isRefused
            ? answer.body?.submission !== undefined
            : undefined,
        isLate,
        outcome: isDismissed
          ? "late_response_after_dismiss"
          : "superseded_response",
        reason: isDismissed ? reason : "superseded_response",
        receipt: verdict.receipt,
        skipReason: verdict.skipReason,
        workflowError: verdict.workflowError,
      });
      return true;
    },
    visitorSource: () => visitorSource(visit, isPixel),
  };
};
export type Job = ReturnType<typeof startJob>;
