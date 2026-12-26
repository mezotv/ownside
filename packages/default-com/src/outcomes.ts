import { fieldsOf, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ErrorKind } from "./loader.js";
import type { Submitted } from "./wire.js";

export type Failure =
  | "http_failure"
  | "null_response"
  | "pending_exhausted"
  | "request_threw";

export const failureOf = (answer: Submitted | null): Failure | undefined => {
  if (!answer) {
    return "null_response";
  }
  if (answer.body?.outcome === "pending") {
    return "pending_exhausted";
  }
  return answer.isRefused || answer.body?.success !== true
    ? "http_failure"
    : undefined;
};

const skipReasons = new Set([
  "blocked",
  "form_unresolved",
  "page_not_allowed",
  "submissions_disabled",
]);
interface Verdict {
  outcome: string;
  reason?: string;
}
/** What Default did with the submission itself. */
export const submissionOf = (body: Value): Verdict | undefined => {
  const { outcome, reason } = fieldsOf(fieldsOf(body).submission);
  if (outcome === "accepted") {
    return { outcome };
  }
  return outcome === "skipped" && isText(reason) && skipReasons.has(reason)
    ? { outcome, reason }
    : undefined;
};
export const workflowOf = (body: Value): Verdict | undefined => {
  const { outcome, reason } = fieldsOf(fieldsOf(body).workflowOutcome);
  if (
    outcome === "dispatched" ||
    outcome === "pending" ||
    outcome === "error"
  ) {
    return { outcome };
  }
  return outcome === "skipped" &&
    (reason === "no_valid_email" || reason === "no_workflow_dispatched")
    ? { outcome, reason }
    : undefined;
};
export const workflowErrorOf = (body: Value) =>
  textOf(fieldsOf(fieldsOf(body).workflow).error) || undefined;

export interface Judgement {
  isFailed: boolean;
  message: ErrorKind;
  outcome: string;
  reason: string;
  receipt: string;
  skipReason: string | undefined;
  workflowError: string | undefined;
}
/** Decide what the visitor and the reports hear about an answer. */
export const judge = (
  body: Fields | null | undefined,
  failure: Failure | undefined
): Judgement => {
  const submission = submissionOf(body ?? undefined);
  const workflowError = workflowErrorOf(body ?? undefined);
  const isFailed = Boolean(failure ?? workflowError);
  const isConfirmed =
    !failure && submission?.outcome === "accepted" && isFailed;
  const isSilent = failure === "request_threw" || failure === "null_response";
  let outcome = isFailed ? "unconfirmed_failure" : "removed";
  let reason: string = workflowError ? "workflow_error" : "no_handoff";
  if (isConfirmed) {
    outcome = "confirmed_error";
  }
  reason = failure ?? reason;
  return {
    isFailed,
    message: isConfirmed ? "receipt" : "timeout",
    outcome,
    reason,
    receipt: submission?.outcome ?? (isSilent ? "no_response" : "absent"),
    skipReason: submission?.reason,
    workflowError,
  };
};
