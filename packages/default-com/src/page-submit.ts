import { randomId } from "@ownside/core/crypto";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { CapturePolicy } from "./capture-policy.js";
import { formContext } from "./context.js";
import { pixelId } from "./form-ids.js";
import type { FormRouter } from "./form-routes.js";
import type { EmailField } from "./names.js";
import { failureOf, workflowErrorOf } from "./outcomes.js";
import type { Failure } from "./outcomes.js";
import { isRecorded } from "./page-rules.js";
import { findTarget } from "./positioning.js";
import { duration, formRoutes } from "./protocol.js";
import { reportFields } from "./reports.js";
import type { Attempt } from "./reports.js";
import { parseHandoff, redirectTo, schedulerUrl } from "./scheduler-links.js";
import type { Handoff } from "./scheduler-links.js";
import type { DisplayMode } from "./settings.js";
import { startJob } from "./submitter.js";
import type { Job, SubmitterContext } from "./submitter.js";
import { pageLocation } from "./visit.js";
import type { FormKey } from "./warmup.js";
import type { Submitted } from "./wire.js";

const longestReport = 600_000;

export interface FormIdentityParts {
  id: string | undefined;
  kind: string;
  marks: string[];
}
/** A form with what the visitor entered. */
export interface PageForm extends FormIdentityParts {
  /** Its name, class, address and method, if it is part of the page. */
  details: Fields;
  instance?: string | undefined;
  responses: Fields | undefined;
}
/** What the page did after this package let the form go on. */
export type Released =
  | { isResumed: false; reason: string }
  | { isResumed: true; mechanism: string };
interface ReleaseOptions {
  /** Facts about the event that held the form. */
  facts: Fields;
  resume: () => Released;
}
export interface SubmitOptions {
  isScheduler: boolean;
  metadata: Fields;
  release?: ReleaseOptions | undefined;
  /** The ID under which the visitor's answers were prepared. */
  warmupId?: string | undefined;
}
interface Verdict {
  isReleased: boolean;
  reason: string;
}
const held = (reason: string): Verdict => ({ isReleased: false, reason });
const freed = (reason: string): Verdict => ({ isReleased: true, reason });

/** The form goes on by itself if Default kept the answers but opened nothing. */
const verdictOf = (answer: Submitted | null, wasRefused: boolean): Verdict => {
  if (failureOf(answer)) {
    return held("request_failed");
  }
  if (workflowErrorOf(answer?.body ?? undefined)) {
    return held("workflow_error");
  }
  return freed(wasRefused ? "handoff_rejected" : "success_no_handoff");
};

const payloadOf = (form: PageForm): Fields => ({
  form_id: form.id,
  ...form.details,
  form_type: form.kind,
  responses: form.responses,
});

interface Ending {
  failure: Failure | undefined;
  isShown: boolean;
  /** The answer named a page that could not be opened. */
  wasRefused: boolean;
}
/** Tell the visitor how a submission without a scheduler ended. */
const finish = (
  job: Job,
  answer: Submitted | null,
  { failure, isShown, wasRefused }: Ending
) => {
  const isSilent =
    !isShown &&
    job.lease?.hasError === false &&
    failure !== undefined &&
    !workflowErrorOf(answer?.body ?? undefined);
  job.conclude(answer, { failure, isSilent });
  return isSilent ? freed("request_failed") : verdictOf(answer, wasRefused);
};

interface PageSubmitterOptions {
  context: SubmitterContext;
  mode: () => DisplayMode;
  policy: CapturePolicy;
  router: FormRouter;
}
/** Send the forms that visitors submit, and open what the answers ask for. */
export const pageSubmitter = ({
  context,
  mode,
  policy,
  router,
}: PageSubmitterOptions) => {
  const { handoffs, reject, schedulers, signal, visit, warmups } = context;
  const { wire } = visit;

  /** The route of a form can name another entry of the catalog. */
  const routed = (form: FormIdentityParts) => {
    const route = router.bind({ id: form.id, kind: form.kind }, form.marks);
    return { pixelFormId: textOf(route.pixel_form_id), route };
  };
  const isAllowed = (form: FormIdentityParts) => {
    const { pixelFormId } = routed(form);
    const id = pixelFormId ? pixelId(pixelFormId) : form.id;
    return policy.allows({ id, kind: form.kind });
  };
  const keyOf = (form: PageForm, id: string | undefined): FormKey => ({
    action: textOf(form.details.form_action),
    className: textOf(form.details.form_class),
    id,
    instance: form.instance,
    kind: form.kind,
    method: textOf(form.details.form_method),
    name: textOf(form.details.form_name),
    pixelFormId: routed(form).pixelFormId,
  });
  const release = (
    { facts, resume }: ReleaseOptions,
    { isReleased, reason }: Verdict,
    attempt: Attempt,
    elapsed?: number
  ) => {
    let result: Fields = { outcome: "not_attempted" };
    if (isReleased) {
      let done: Released;
      try {
        done = resume();
      } catch {
        done = { isResumed: false, reason: "release_threw" };
      }
      result = done.isResumed
        ? { outcome: "resumed", resume_mechanism: done.mechanism }
        : { not_resumed_reason: done.reason, outcome: "not_resumed" };
    }
    wire.report(formRoutes.release, {
      reason,
      ...result,
      ...facts,
      elapsed_ms: elapsed === undefined ? undefined : duration(elapsed),
      elapsed_ms_clamped:
        elapsed === undefined ? undefined : elapsed > longestReport,
      ...reportFields(attempt),
    });
  };

  const openScheduler = (
    job: Job,
    answer: Submitted,
    handoff: Handoff,
    target: HTMLElement | undefined
  ): Verdict | undefined => {
    const { clickable, lease } = job;
    const wasFailed = lease?.hasError
      ? held("handoff_rejected")
      : verdictOf(answer, true);
    const url = schedulerUrl(handoff.url, reject);
    if (!url) {
      clickable?.dispose("rejected_handoff");
      lease?.cover.refuse();
      return wasFailed;
    }
    const cover = job.cover(workflowErrorOf(answer.body ?? undefined));
    const page = handoffs.forward(
      { ...handoff, url: url.href },
      clickable?.timing()
    );
    if (page && redirectTo(page)) {
      cover?.lift();
      clickable?.dispose("redirected");
      return undefined;
    }
    if (page) {
      handoffs.clear();
    }
    const isOpen = schedulers.showAutomatic(url.href, {
      config: handoff.config,
      cover,
      target,
      watcher: clickable?.watcher,
    });
    return isOpen ? undefined : wasFailed;
  };
  /** Follow an answer. Returns what happens to a form that was held. */
  const follow = (
    job: Job,
    answer: Submitted | null,
    isShown: boolean,
    target: HTMLElement | undefined
  ): Verdict | undefined => {
    if (job.superseded(answer)) {
      return held("request_failed");
    }
    const failure = failureOf(answer);
    if (failure === "pending_exhausted") {
      job.exhausted(answer);
      return held(failure);
    }
    job.clickable?.answered(job.facts);
    const { lease } = job;
    const workflow = answer?.body?.workflow;
    const { redirect, scheduler } = parseHandoff(workflow);
    if (answer && scheduler) {
      return openScheduler(job, answer, scheduler, target);
    }
    const workflowError = workflowErrorOf(answer?.body ?? undefined);
    if (redirect && redirectTo(redirect)) {
      job.cover(workflowError)?.lift();
      return undefined;
    }
    const isRedirect = fieldsOf(fieldsOf(workflow).handoff).type === "redirect";
    if (isRedirect && lease?.hasError) {
      lease.settle();
      return held("handoff_rejected");
    }
    return finish(job, answer, {
      failure,
      isShown,
      wasRefused: redirect !== undefined,
    });
  };

  return {
    /** Whether the account lets this form be recorded on the page. */
    allows: isAllowed,
    /** Whether the page and the account let a form be recorded. */
    get isOpen() {
      return !signal.aborted && (isRecorded() || policy.isOpen);
    },
    async submit(
      form: PageForm,
      { isScheduler, metadata, release: hold, warmupId }: SubmitOptions
    ) {
      if (!this.isOpen || !isAllowed(form)) {
        return;
      }
      if (!isRecorded()) {
        wire.allowReports();
      }
      const details = formContext(visit);
      const display = mode();
      const place = display === true || display === false ? {} : display;
      const target = findTarget(place.target);
      const isShown = isScheduler && place.loader !== false;
      const { route } = routed(form);
      const prepared = warmups.take(
        keyOf(form, warmupId || form.id),
        form.responses ?? {}
      );
      const submissionId = randomId();
      const attempt: Attempt = {
        anonymousId: textOf(details.anonymousId),
        htmlFormId: form.id,
        path: location.pathname,
        polls: 0,
        retries: 0,
        sessionId: textOf(details.sessionId),
        submissionId,
        submissionSource: "website",
      };
      const job = startJob(context, {
        attempt,
        hasLease: isScheduler,
        isMeasured: isScheduler,
        isShown,
        listener: form.kind,
        target,
      });
      let answer: Submitted | null = null;
      let verdict: Verdict | undefined;
      try {
        answer = await job.send({
          ...payloadOf(form),
          ...route,
          submission_id: submissionId,
          ...details,
          location: { ...pageLocation(), referrer: details.referrer },
          metadata: {
            ...metadata,
            anonymous_id_source: job.visitorSource(),
            ...prepared,
          },
        });
        verdict = follow(job, answer, isShown, target);
      } catch {
        job.superseded(null, "request_threw");
        const isSilent =
          !isShown && job.lease !== undefined && !job.lease.hasError;
        job.conclude(null, { failure: "request_threw", isSilent });
        verdict = isSilent ? freed("request_failed") : held("request_failed");
      } finally {
        job.clickable?.dispose();
      }
      if (hold && isScheduler && verdict && !signal.aborted) {
        const { requestId, workflowExecutionId } = job.facts;
        const { anonymousId, htmlFormId, polls, retries, sessionId } = attempt;
        release(
          hold,
          verdict,
          {
            anonymousId,
            htmlFormId,
            polls: answer ? polls : undefined,
            requestId,
            retries: answer ? retries : undefined,
            sessionId,
            submissionId,
            workflowExecutionId,
          },
          job.elapsed()
        );
      }
    },
    /** Tell Default what a visitor entered into a field. */
    async touched(
      form: PageForm,
      change: Fields,
      email: EmailField | undefined
    ) {
      if (!this.isOpen || !isAllowed(form) || !visit.consent.state.analytics) {
        return;
      }
      const { js_route: _mark, ...route } = routed(form).route;
      const request = wire.ask(
        formRoutes.interaction,
        {
          ...payloadOf(form),
          ...route,
          ...change,
          location: pageLocation(),
          ...formContext(visit),
        },
        { explicit: !isRecorded() }
      );
      const read = async () => {
        const answer = await request;
        return answer?.body;
      };
      await warmups.follow(keyOf(form, form.id), email, read());
    },
  };
};
export type PageSubmitter = ReturnType<typeof pageSubmitter>;
