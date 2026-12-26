import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AnalyticsEntry } from "./analytics-queue.js";
import { createEmbedCaptcha } from "./embed-captcha.js";
import { createLiveCheck } from "./embed-check.js";
import { contextOf, refusalsOf, embedVersion } from "./embed-context.js";
import { createDayRules } from "./embed-days.js";
import {
  answerNameOf,
  formEnd,
  formView,
  rendererView,
  thanksView,
} from "./embed-frame.js";
import { createMailbox } from "./embed-mailbox.js";
import { createNotes } from "./embed-notes.js";
import { captchaName, partsWithin } from "./embed-parts.js";
import type { EmbedForm } from "./embed-parts.js";
import { createRecall } from "./embed-recall.js";
import { createSessions } from "./embed-session.js";
import { htmlOf, languageOf } from "./embed-shell.js";
import { createEmbedState } from "./embed-state.js";
import { createTrap } from "./embed-trap.js";
import { createUploads } from "./embed-uploads.js";
import { publicValues } from "./embed-values.js";
import { createEmbedView } from "./embed-view.js";
import { createEmbedVisitor } from "./embed-visitor.js";
import { openAddress, withVisitor } from "./forms-answer.js";
import type { CaptchaHook } from "./forms-form.js";
import { createCanvas } from "./forms-view.js";
import type { FormVisitor } from "./forms-visitor.js";
import type { Hosts } from "./hosts.js";

export type EmbedMoment =
  | "on-interaction:navigate"
  | "on-interaction:navigate:next"
  | "on-interaction:navigate:previous"
  | "on-ready"
  | "on-submission:failed"
  | "on-submission:success";
export interface EmbedHost {
  captcha: CaptchaHook | undefined;
  /** What HubSpot switched on for the account. The form does not wait for it. */
  controls: Promise<Fields>;
  count: (name: string) => void;
  formId: string;
  hosts: Hosts;
  instanceId: string;
  /** Facts about the page around the form. */
  page: () => Fields;
  /** The region that the page asked for. The form itself can live in another. */
  pageRegion: string;
  portalId: string;
  query: ReadonlyMap<string, string>;
  region: string;
  signal: AbortSignal;
  /** The element of the form, in its own frame. */
  target: HTMLElement;
  tell: (moment: EmbedMoment) => void;
  /** Scroll to the start of the form if it lies above the window. */
  toTop: () => void;
  /** Pass a command to the tracker. */
  track: (command: AnalyticsEntry) => void;
  visitor: FormVisitor;
}
const warningTime = 3000;

/** Show a form, and send its answers to HubSpot. */
export const startEmbed = (host: EmbedHost, form: EmbedForm) => {
  const {
    count,
    formId,
    hosts,
    instanceId,
    portalId,
    region,
    signal,
    target,
    tell,
  } = host;
  const { locale, settings } = form;
  const htmlId = `${instanceId}-${formId}`;
  const canvas = createCanvas(target, signal);
  const redraw = canvas.draw;
  const all = form.steps.flatMap(partsWithin);
  let controls: Fields = {};
  let phase: "done" | "leaving" | "open" | "sending" = "open";
  let attempts = 0;
  let hasFocus = false;
  let isVisible = false;
  let refusal = "";
  let warning = "";
  let announcement = "";
  let conversionId = "";
  let redirectUrl = "";

  const text = (key: string, values: Record<string, string> = {}) =>
    (textOf(form.translations[key]) ?? "").replaceAll(
      /\{\{\s*(?<name>\w+)\s*\}\}/gu,
      (whole, name: string) => values[name] ?? whole
    );
  const notes = createNotes(redraw);
  const days = createDayRules(
    `${hosts.forms}/submissions-validation/v1/property-options/${portalId}`,
    redraw,
    signal
  );
  const state = createEmbedState({
    daysOf: days.of,
    form,
    live: createLiveCheck({
      locale,
      signal,
      updatedAt: form.updatedAt,
      url: `${hosts.forms}/submissions-validation/v1/validate/${portalId}/${formId}`,
    }),
    query: host.query,
    redraw,
    signal,
  });
  const { steps } = state;
  const visitor = createEmbedVisitor({
    form,
    locate: (question) =>
      `${hosts.forms}/embed/v4/${question}/${portalId}/${formId}`,
    notes,
    redraw,
    signal,
    state,
  });
  const recall = createRecall(portalId, state, signal);
  const uploads = createUploads({
    redraw,
    set: (name, value) => state.set(name, value, "visitor"),
    signal,
    text,
    url: `${hosts.forms}/submissions-files/v1/upload/files?formGuid=${formId}&portalId=${portalId}&locale=${locale}`,
  });
  const mailbox = createMailbox({
    endpoint: `${hosts.forms}/emailcheck/v1`,
    form,
    formId,
    lang: languageOf(locale),
    portalId,
    redraw,
    signal,
    state,
    text,
  });
  const view = target.ownerDocument.defaultView;
  const sessions = view
    ? createSessions({
        facts: {
          embedVersion,
          formId,
          portalId: Number(portalId),
        },
        isWanted: () =>
          controls.enabledHeartbeat === true && host.visitor.isAllowed(),
        note: (formSessionId) => notes.add({ formSessionId }),
        parts: all,
        position: () => steps.position,
        signal,
        url: `${hosts.forms}/form/analytics/v1/session`,
        view,
      })
    : undefined;
  state.extend({
    blurred: (name) => sessions?.blur(name),
    changed(name, origin) {
      if (origin === "visitor") {
        sessions?.change(name);
      }
      sessions?.follow();
      visitor.follow();
      mailbox.follow();
      if (origin === "visitor" && settings.resumeFormFill) {
        recall.follow();
      }
    },
    focused: (name) => sessions?.focus(name),
    moreChecks: uploads.checks,
  });
  const captcha = createEmbedCaptcha({
    controls: () => controls,
    hook: host.captcha,
    notes,
    parts: all,
    redraw,
  });
  const trap = settings.hpEnabled ? createTrap(htmlId) : undefined;
  const track = (
    name: "trackFormInteraction" | "trackFormView" | "trackFormVisible"
  ) =>
    host.track([
      name,
      formId,
      instanceId,
      { formType: textOf(form.formType) ?? "" },
    ]);

  const move = (moment: "next" | "previous", step: string | undefined) => {
    if (step === undefined) {
      return;
    }
    steps.go(step);
    sessions?.follow();
    redraw();
    if (moment === "next") {
      host.toTop();
    }
    if (isVisible) {
      track("trackFormVisible");
    }
    tell(`on-interaction:navigate:${moment}`);
    tell("on-interaction:navigate");
  };
  const next = () => {
    steps.tryToLeave();
    state.markStep();
    redraw();
    state.whenChecked(() => {
      const wrong = state.stepProblem;
      if (!wrong) {
        move("next", steps.next);
        return;
      }
      const field = target.ownerDocument.querySelector(
        `[id="${instanceId}-${wrong.id}-input"]`
      );
      if (field) {
        htmlOf(field).focus();
      }
    });
  };

  const draw = createEmbedView({
    captcha: captcha.drawsWith,
    date: {
      daysOf: days.of,
      hasCalendar: () => controls.datePickerField === true,
    },
    host: {
      alert() {
        if (attempts === 0) {
          return;
        }
        const key = state.refusal;
        return {
          attempt: attempts,
          text: key
            ? text(`GLOBAL_ERROR_${key}`) || `GLOBAL_ERROR_${key}`
            : refusal,
          warning,
        };
      },
      country: () => visitor.country,
      emailInfo: mailbox.view,
      htmlId,
      instanceId,
      isDone: () => phase === "done" || phase === "leaving",
      isSending: () => phase === "sending",
      isShortening: () => visitor.isShortening,
      locale,
      next,
      notes,
      previous: () => move("previous", steps.previous),
      redraw,
      reset: visitor.reset,
      settings,
      signal,
      state,
      text,
      upload: uploads.choose,
      uploadInfo: uploads.infoOf,
    },
  });

  const send = async () => {
    announcement = "Form is submitting";
    redraw();
    await captcha.read();
    if (trap) {
      notes.add({ hp: trap.close() });
    }
    refusal = "";
    warning = "";
    phase = "sending";
    if (settings.resumeFormFill) {
      recall.save();
    }
    redraw();
    const element = target.querySelector<HTMLFormElement>("form.hsfc-Form");
    if (element && !signal.aborted) {
      // A field named "submit" would hide the method of the element itself.
      HTMLFormElement.prototype.submit.call(element);
    }
  };
  const submit = () => {
    if (phase !== "open") {
      return;
    }
    attempts += 1;
    state.markAll();
    if (state.shown().some(({ problems }) => problems.length > 0)) {
      count("SUBMIT_ATTEMPT_WITH_VALIDATION_ERRORS");
      redraw();
      tell("on-submission:failed");
      return;
    }
    void quietly(send());
  };
  const finish = (data: Fields) => {
    count("SUBMISSION_SUCCESS");
    sessions?.submitted();
    conversionId = textOf(data.conversionId) ?? "";
    const address = textOf(data.redirectUrl) ?? "";
    redirectUrl =
      address && data.automaticLinker !== false
        ? withVisitor(address, host.visitor.facts())
        : address;
    // A visitor who goes to another page sees the form until then.
    phase = redirectUrl ? "leaving" : "done";
    redraw();
    tell("on-submission:success");
    if (redirectUrl) {
      // The page may have refused while it heard of the answer.
      const isKnown = host.visitor.isAllowed() && !signal.aborted;
      openAddress(isKnown ? redirectUrl : address);
    }
  };
  const refuse = (data: Fields) => {
    phase = "open";
    captcha.reset();
    for (const { name, problem } of refusalsOf(data)) {
      state.refuse(name, problem);
    }
    if (data.validationResults) {
      count("SUBMIT_ATTEMPT_WITH_SUBMISSION_VALIDATION_ERRORS");
    }
    const key =
      data.status === 429
        ? "TOO_MANY_REQUESTS"
        : textOf(data.formSubmissionError);
    const message = textOf(data.localizedVisitorErrorMessage);
    refusal =
      key && (message || data.status === 429)
        ? text(`GLOBAL_ERROR_${key}`) || message || `GLOBAL_ERROR_${key}`
        : "";
    count("SUBMISSION_FAILURE");
    redraw();
    tell("on-submission:failed");
  };
  const receive = (data: Fields) => {
    if (!data.accepted) {
      refuse(data);
      return;
    }
    warning = textOf(data.localizedVisitorWarningMessage) ?? "";
    if (warning) {
      redraw();
      later(signal, warningTime, () => finish(data));
    } else {
      finish(data);
    }
  };
  view?.addEventListener(
    "message",
    ({ data, source }: MessageEvent<Value>) => {
      const frame = target.querySelector<HTMLIFrameElement>(
        `iframe[name="${answerNameOf(htmlId)}"]`
      );
      if (
        frame?.contentWindow === source &&
        isFields(data) &&
        isPresent(data.accepted) &&
        isPresent(data.formGuid)
      ) {
        receive(data);
      }
    },
    { signal }
  );

  const questions = () =>
    formView(
      {
        action: `${hosts.forms}/submissions/v3/public/submit/formsnext/multipart/${portalId}/${formId}`,
        formId,
        htmlId,
        instanceId,
        locale,
        portalId,
        region,
      },
      submit,
      [
        ...form.steps.flatMap(draw),
        trap?.view(),
        ...formEnd(
          htmlId,
          JSON.stringify(
            contextOf({
              captchaStatus: captcha.status,
              emailStatus: mailbox.status,
              form,
              formId,
              metadata: notes.all(),
              page: host.page(),
              portalId,
              region: host.pageRegion,
              state,
            })
          ),
          announcement
        ),
      ]
    );
  canvas.show(() => [
    rendererView(instanceId, [
      phase === "done"
        ? thanksView(locale, form.after.flatMap(draw))
        : questions(),
    ]),
  ]);
  const sight = new IntersectionObserver((entries) => {
    if (entries.some(({ isIntersecting }) => isIntersecting)) {
      sight.disconnect();
      isVisible = true;
      track("trackFormVisible");
    }
  });
  signal.addEventListener("abort", () => sight.disconnect(), { once: true });
  const element = target.querySelector("form");
  if (element) {
    sight.observe(element);
  }
  target.addEventListener(
    "focusin",
    () => {
      if (!hasFocus) {
        hasFocus = true;
        track("trackFormInteraction");
      }
    },
    { signal }
  );
  target.addEventListener("focusout", mailbox.follow, { signal });
  host.visitor.onChange(redraw, signal);
  count("RENDER_SUCCESS");
  if (settings.resumeFormFill) {
    recall.restore();
  }
  state.checkAll();
  visitor.follow();
  track("trackFormView");
  const { hutk } = host.page();
  if (hutk) {
    void quietly(visitor.recognize(String(hutk)));
  }
  const learn = async () => {
    controls = await host.controls;
    if (controls.datePickerField === true && !signal.aborted) {
      days.load(
        all.filter(({ kind }) => kind === "date").map(({ name }) => name)
      );
    }
    redraw();
  };
  void quietly(learn());
  return {
    addMetadata: (more: Fields) => notes.add(more),
    get conversionId() {
      return conversionId;
    },
    get redirectUrl() {
      return redirectUrl;
    },
    set(name: string, value: Value) {
      if (!state.answers.has(name)) {
        throw new Error(`The form has no field with the name ${name}`);
      }
      state.set(name, value, "api");
    },
    values: () => publicValues(state.answers.values(), captchaName),
  };
};
export type RunningEmbed = ReturnType<typeof startEmbed>;
