import { randomId } from "@ownside/core/crypto";
import { fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { AttributionKeeper } from "./attribution.js";
import { formContext } from "./context.js";
import {
  directForm,
  formDetails,
  formOf,
  idOf,
  instanceOf,
  shadowOf,
} from "./form-dom.js";
import { nameOf } from "./form-fields.js";
import { resolveMode } from "./loader-theme.js";
import {
  failureOf,
  submissionOf,
  workflowErrorOf,
  workflowOf,
} from "./outcomes.js";
import { findTarget } from "./positioning.js";
import type { Cover } from "./presentation.js";
import { formRoutes } from "./protocol.js";
import {
  embedAddress,
  parseHandoff,
  redirectTo,
  schedulerUrl,
} from "./scheduler-links.js";
import type { Handoff } from "./scheduler-links.js";
import type {
  DisplayMode,
  SubmitFormOptions,
  SubmitFormResult,
} from "./settings.js";
import { startJob } from "./submitter.js";
import type { Job, SubmitterContext } from "./submitter.js";
import type { TreeTracker } from "./trees.js";
import { pageLocation } from "./visit.js";
import type { Submitted } from "./wire.js";

const warmupLimit = 800;
/** The page cannot set these fields of the metadata. */
const reserved = new Set([
  "anonymous_id_source",
  "enter_fallback_mode",
  "form_lookup",
  "form_root",
  "html_capture_trigger",
  "retry_supported",
  "scheduler_matched",
  "transport_retried",
]);
const refusal = (error: string): SubmitFormResult => ({
  error,
  status: 0,
  success: false,
});
const isShownFor = (mode: DisplayMode) =>
  mode === true || (mode !== false && mode.loader === true);

const focusedForm = () => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  return element ? (directForm(element) ?? formOf(element)) : undefined;
};
/** Find the form that a call stands for. Default asks how it was found. */
const lookUp = (
  { formId, pixelFormId }: SubmitFormOptions,
  trees: TreeTracker
) => {
  const forms = trees.formsOf(document);
  const byId = formId && forms.find((form) => idOf(form) === formId);
  if (byId) {
    return { form: byId, lookup: "html_id" };
  }
  const focused = focusedForm();
  if (focused) {
    return { form: focused, lookup: "active_field" };
  }
  if (!pixelFormId) {
    return { lookup: "none" };
  }
  const marked = forms.filter((form) =>
    [form.dataset.pixelFormId, form.dataset.formId].includes(pixelFormId)
  );
  if (marked.length === 1 && marked[0]) {
    return { form: marked[0], lookup: "pixel_id" };
  }
  return forms.length === 1 && forms[0]
    ? { form: forms[0], lookup: "lone_form" }
    : { lookup: "none" };
};

const outward = (
  address: URL,
  attribution: AttributionKeeper,
  { background, theme }: SubmitFormOptions
) => embedAddress(address, attribution, { background, theme }).href;

type Opened = Pick<SubmitFormResult, "redirect" | "scheduler">;
interface Opening {
  cover: Cover | undefined;
  mode: DisplayMode;
  options: SubmitFormOptions;
}
const openScheduler = (
  { handoffs, reject, schedulers, visit }: SubmitterContext,
  { clickable, lease }: Job,
  handoff: Handoff,
  { cover, mode, options }: Opening
): Opened => {
  const url = schedulerUrl(handoff.url, reject);
  if (!url || !clickable) {
    clickable?.dispose("rejected_handoff");
    lease?.cover.refuse();
    return {};
  }
  const { background, theme } = options;
  const page = handoffs.forward(
    { ...handoff, url: url.href },
    clickable.timing(),
    theme
  );
  const address = outward(url, visit.attribution, options);
  const isMoved = page !== undefined && redirectTo(page);
  if (page && !isMoved) {
    handoffs.clear();
  }
  if (isMoved || mode === false) {
    clickable.dispose(isMoved ? "redirected" : "disabled_display");
    cover?.lift();
  } else {
    schedulers.show(address, mode, {
      ...(background && { background }),
      config: handoff.config,
      cover,
      ...(theme && { theme }),
      watcher: clickable.watcher,
    });
  }
  return {
    ...(isMoved && { redirect: { url: page } }),
    scheduler: { url: address },
  };
};

/** Open what an answer asks for, and tell the page where. */
const follow = (
  context: SubmitterContext,
  job: Job,
  answer: Submitted,
  options: SubmitFormOptions,
  mode: DisplayMode
): Opened => {
  const { redirect, scheduler } = parseHandoff(answer.body?.workflow);
  const cover = job.cover(workflowErrorOf(answer.body ?? undefined));
  if (scheduler) {
    return openScheduler(context, job, scheduler, { cover, mode, options });
  }
  if (redirect && redirectTo(redirect)) {
    cover?.lift();
    return { redirect: { url: redirect } };
  }
  if (redirect && job.lease?.hasError) {
    job.lease.settle();
  } else {
    job.conclude(answer);
  }
  return {};
};

const failed = (answer: Submitted | null, submissionId: string) => {
  if (answer?.body?.outcome === "pending") {
    return {
      error: "Form submission is still processing",
      outcome: "pending",
      status: answer.status,
      submissionId: textOf(answer.body.submission_id) ?? submissionId,
      success: false,
    };
  }
  const refused = answer?.isRefused
    ? `Request to ${formRoutes.submission} failed with status ${answer.status}`
    : "Form submission was not successful";
  const fallback = answer ? refused : "Form submission request failed";
  return {
    error: textOf(answer?.body?.error) ?? fallback,
    status: answer?.status ?? 0,
    success: false,
  };
};
const succeeded = ({ body, status }: Submitted): SubmitFormResult => {
  const { outcome, submission_id: id, workflow } = body ?? {};
  const submission = submissionOf(body ?? undefined);
  const workflowOutcome = workflowOf(body ?? undefined);
  return {
    status,
    success: true,
    ...(textOf(outcome) && { outcome: String(outcome) }),
    ...(textOf(id) && { submissionId: String(id) }),
    ...(isFields(workflow) && { workflow }),
    ...(submission && { submission }),
    ...(workflowOutcome && { workflowOutcome }),
  };
};

/** The metadata and the prepared answers of a submission. */
const describe = async (
  { warmups }: SubmitterContext,
  trees: TreeTracker,
  options: SubmitFormOptions,
  responses: Fields
): Promise<Fields> => {
  const { formId, metadata, pixelFormId } = options;
  const { form, lookup } = lookUp(options, trees);
  const shown = form && formDetails(form);
  const warmed = await warmups.wait(
    {
      action: shown?.form_action,
      className: shown?.form_class,
      id: formId,
      instance: form && instanceOf(form),
      kind: "html",
      method: shown?.form_method,
      name: form && nameOf(form),
      pixelFormId,
    },
    responses,
    warmupLimit
  );
  const own = Object.entries(metadata ?? {}).filter(
    ([name]) => !reserved.has(name)
  );
  const root = form && shadowOf(form) ? "shadow" : "document";
  return {
    ...Object.fromEntries(own),
    form_lookup: lookup,
    form_root: form && root,
    ...warmed,
  };
};

/** Send the answers that a page passes to `submitForm`. */
export const submitForm = async (
  context: SubmitterContext,
  trees: TreeTracker,
  options: SubmitFormOptions,
  defaultMode: DisplayMode
): Promise<SubmitFormResult> => {
  const { formId, pixelFormId, theme } = options;
  if (!formId && !pixelFormId) {
    return refusal("pixelFormId or formId is required");
  }
  const responses: Fields = Object.fromEntries(
    Object.entries(fieldsOf(options.responses)).filter(
      ([, value]) => value !== null && value !== undefined
    )
  );
  if (Object.keys(responses).length === 0) {
    return refusal("responses must include at least one field");
  }
  const { visit } = context;
  const details = formContext(visit);
  const mode = options.autoDisplayScheduler ?? defaultMode;
  const submissionId = randomId();
  const attempt = {
    anonymousId: textOf(details.anonymousId),
    htmlFormId: formId,
    path: location.pathname,
    pixelFormId,
    polls: 0,
    retries: 0,
    sessionId: textOf(details.sessionId),
    submissionId,
    submissionSource: "sdk",
  };
  const job = startJob(context, {
    attempt,
    hasLease: mode !== false,
    isMeasured: true,
    isShown: isShownFor(mode),
    listener: "sdk",
    look: resolveMode(theme ?? "auto"),
    target:
      mode === true || mode === false ? undefined : findTarget(mode.target),
  });
  try {
    const waitedFrom = performance.now();
    const described = await describe(context, trees, options, responses);
    job.clickable?.warmedUp(performance.now() - waitedFrom);
    const answer = await job.send({
      ...details,
      form_id: formId,
      form_type: "html",
      location: { ...pageLocation(), referrer: details.referrer },
      metadata: { ...described, anonymous_id_source: job.visitorSource() },
      pixel_form_id: pixelFormId,
      responses,
      submission_id: submissionId,
      submission_source: "sdk",
    });
    const isSuperseded = job.superseded(answer);
    if (isSuperseded) {
      job.clickable?.dispose();
    }
    const failure = failureOf(answer);
    if (failure === "pending_exhausted") {
      job.exhausted(answer);
      return failed(answer, submissionId);
    }
    job.clickable?.answered(job.facts);
    if (!answer || failure) {
      job.conclude(answer, { failure });
      return failed(answer, submissionId);
    }

    return isSuperseded
      ? succeeded(answer)
      : {
          ...succeeded(answer),
          ...follow(context, job, answer, options, mode),
        };
  } catch (error) {
    job.superseded(null, "request_threw");
    job.conclude(null, { failure: "request_threw" });
    throw error;
  } finally {
    job.clickable?.dispose();
  }
};
