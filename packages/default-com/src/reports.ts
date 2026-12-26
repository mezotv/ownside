import type { Fields } from "@ownside/core/values";

/** What reports about one submission have in common. */
export interface Attempt {
  anonymousId?: string | undefined;
  handoffType?: string | undefined;
  htmlFormId?: string | undefined;
  path?: string | undefined;
  pixelFormId?: string | undefined;
  polls?: number | undefined;
  requestId?: string | undefined;
  retries?: number | undefined;
  serverTiming?: string | undefined;
  sessionId?: string | undefined;
  submissionId?: string | undefined;
  submissionSource?: string | undefined;
  workflowExecutionId?: string | undefined;
}
const longestId = 128;
const longestText = 2000;

export const reportFields = (attempt: Attempt): Fields => ({
  anonymousId: attempt.anonymousId || undefined,
  form_submission_attempt_id: attempt.submissionId,
  form_submission_poll_count: attempt.polls,
  form_submission_retry_count: attempt.retries,
  html_form_id: attempt.htmlFormId?.slice(0, longestId) || undefined,
  path: attempt.path?.slice(0, longestText) || undefined,
  pixel_form_id: attempt.pixelFormId || undefined,
  request_id: attempt.requestId,
  server_timing: attempt.serverTiming?.slice(0, longestText),
  sessionId: attempt.sessionId || undefined,
  submission_source: attempt.submissionSource,
  workflow_execution_id: attempt.workflowExecutionId,
});
