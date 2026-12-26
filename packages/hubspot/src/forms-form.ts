import { quietly } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { fieldsOf, isText, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { whenSeen } from "./dom.js";
import {
  captchaProblem,
  fieldRefusals,
  openAddress,
  readVerdict,
  refusalOf,
  withVisitor,
} from "./forms-answer.js";
import type { FormVerdict } from "./forms-answer.js";
import { createCalendar } from "./forms-calendar.js";
import type { Calendar } from "./forms-calendar.js";
import {
  createContext,
  pageFacts,
  plainCopy,
  readQuery,
} from "./forms-context.js";
import type { FormTimes } from "./forms-context.js";
import { FormRequestError } from "./forms-definition.js";
import { metaOf } from "./forms-field.js";
import type { FormEntry, FormProblem, FormValue } from "./forms-field.js";
import { names } from "./forms-fields.js";
import type { FieldHost } from "./forms-fields.js";
import { runCallback } from "./forms-handle.js";
import type { FormControl } from "./forms-handle.js";
import { formAttributes, groupViews, hasColumns } from "./forms-layout.js";
import { legalView } from "./forms-legal.js";
import { addFont, cssOf, isWebFont, styleOf } from "./forms-look.js";
import { buildModel } from "./forms-model.js";
import { joinOptions, mergeOptions } from "./forms-options.js";
import type {
  FormElement,
  FormEvent,
  FormEvents,
  FormOptions,
  FormSetup,
  InvalidField,
  SubmittedValue,
} from "./forms-options.js";
import {
  answerView,
  captchaView,
  resetView,
  rollupView,
  submitView,
  thanksView,
  viralityView,
} from "./forms-parts.js";
import { createFormState } from "./forms-state.js";
import type { FormState } from "./forms-state.js";
import {
  chooseLocale,
  createTexts,
  hasTexts,
  loadTexts,
} from "./forms-texts.js";
import type { FormTexts } from "./forms-texts.js";
import { createCanvas } from "./forms-view.js";
import type { View, ViewChild } from "./forms-view.js";
import type { FormVisitor } from "./forms-visitor.js";
import type { Hosts } from "./hosts.js";

/** What Google's script needs to know for a token. */
export interface CaptchaRequest {
  action: string;
  /** Version 3, which asks the visitor nothing. */
  isInvisible: boolean;
  siteKey: string;
}
export type CaptchaHook = (request: CaptchaRequest) => Promise<string> | string;
export interface FormHost {
  captcha: CaptchaHook | undefined;
  control: FormControl;
  definition: Fields;
  hosts: Hosts;
  /** What the content management system of HubSpot knows about the page. */
  hsVars: () => Fields;
  setup: FormSetup;
  signal: AbortSignal;
  target: HTMLElement;
  times: Pick<FormTimes, "loaded" | "started">;
  visitor: FormVisitor;
  webFonts: boolean;
}
type JQuery = (element: Element) => HTMLElement & {
  on?: (type: string, listener: (event: Event) => void) => void;
};
interface FormsWindow {
  hsInEditor?: boolean;
  jQuery?: JQuery;
}
// Public keys with which HubSpot's server checks the tokens.
export const siteKeys = {
  invisible: "6Lewn1AsAAAAAFK5txfiwVScHASHFDoR0eIZ99Vh",
  visible: "6Ld_ad8ZAAAAAAqr0ePo1dUfAi0m4KPkCMQYwPPm",
};
const popUpForm = 11;
const required = new Set([
  "missingOptionSelection",
  "missingSelect",
  "required",
]);
type EventData =
  | Fields
  | readonly InvalidField[]
  | readonly SubmittedValue[]
  | SentAnswers;
interface SentAnswers {
  conversionId: Value;
  formGuid: Value;
  redirectUrl: string;
  submissionValues: Record<string, FormValue>;
}
type Phase = "open" | "sending" | "sent";

/** Show one form and take it from the first field to the answer of the server. */
export const startForm = ({
  captcha,
  control,
  definition: first,
  hosts,
  hsVars,
  setup: chosen,
  signal,
  target,
  times: { loaded, started },
  visitor,
  webFonts,
}: FormHost) => {
  const page: FormsWindow & Window = window;
  const { form: handle } = control;
  const { instanceId } = handle;
  const owner = target.ownerDocument;
  const view = owner.defaultView ?? window;
  const facts = pageFacts(hsVars());
  const formId = String(chosen.values.formId);
  const portalId = String(chosen.values.portalId);
  const formInstanceId = textOf(chosen.values.formInstanceId);
  const key = names(formId, formInstanceId).replace(" ", "_");
  const own = `${formId}_${instanceId}`;
  const endpoint = (textOf(chosen.values.formsBaseUrl) ?? hosts.forms).replace(
    /\/$/u,
    ""
  );
  const answerName = `target_iframe_${key}`;
  const { draw, show } = createCanvas(target, signal);
  const calendars = new Map<string, Calendar>();
  const sheet = owner.createElement("style");
  sheet.id = `hs-form-style${own}`;
  let captchaStatus = "NOT_APPLICABLE";
  let definition: Fields = {};
  let hasTouched = false;
  let isAttempted = false;
  let isVisitorForgotten = false;
  let model = buildModel({}, {}, new Map());
  let openDate: string | undefined;
  let phase: Phase = "open";
  let refusal: FormProblem | undefined;
  let rendered = 0;
  let setup = chosen;
  let state: FormState;
  let texts: FormTexts;
  let token = "";
  let verdict: Fields = {};
  let viralHeight = 0;
  let warning = "";

  const options = () => setup.values;
  const formOf = () => fieldsOf(definition.form);
  const scopes = () => fieldsOf(definition.scopes);
  const isRaw = () =>
    scopes().rawHtmlAccess === true &&
    model.metaData.get("renderRawHtml") === "true";
  const isInvisible = () =>
    textOf(formOf().captchaVersion)?.toLowerCase() === "v3";
  const visit = (): Fields => {
    const { hutk, ...rest } = visitor.facts();
    return isVisitorForgotten ? rest : { ...rest, hutk };
  };
  const find = () =>
    target.querySelector<HTMLElement>(`[data-instance-id="${instanceId}"]`);
  const elementOf = (): FormElement => {
    const element = find();
    return element && isCallable(page.jQuery) ? page.jQuery(element) : element;
  };
  const emit = <Name extends FormEvent>(
    name: Name,
    input: FormEvents[Name],
    data: EventData = {}
  ) => {
    runCallback(setup.callbacks, name, input);
    try {
      control.trigger(name, ...input);
    } catch (error) {
      console.error(`A listener of the form event ${name} failed`, error);
    }
    page.postMessage(
      { data, eventName: name, id: formId, type: "hsFormCallback" },
      "/"
    );
  };
  const report = (name: string) => emit("onAnalyticEvent", [name, {}]);
  const fail = (name: string, detail: Fields) =>
    emit("onFormError", [name, null, detail], plainCopy(detail));
  const failRendering = (name: string, error: Error | string, detail?: Value) =>
    emit("onRenderError", [name, error, detail ?? {}], plainCopy(detail));
  const track = (
    name: "trackFormInteraction" | "trackFormView" | "trackFormVisible"
  ) =>
    visitor.track([
      name,
      formId,
      instanceId,
      { formType: numberOf(formOf().formTypeNumber) ?? popUpForm },
    ]);
  const submitText = () => {
    const { submitText: text } = formOf();
    return (
      textOf(options().submitText) ||
      texts.ownText("submitText") ||
      (isText(text) && text && text !== "Submit"
        ? text
        : texts.text("submitText"))
    );
  };

  const context = () =>
    createContext({
      analytics: visit(),
      captcha: { isInvisible: isInvisible(), status: captchaStatus },
      emailStatus: state.emailStatus(),
      instanceId,
      locale: texts.locale,
      model,
      options: options(),
      page: facts,
      sent: state.sent(),
      shown: state.shown(),
      times: { loaded, rendered, started },
      view,
    });
  /** The whole answer, in the order that events show. */
  const answers = (): SubmittedValue[] => [
    ...state.sent().map(({ field, value }) => ({ name: field.id, value })),
    { name: "hs_context", value: context() },
    ...(formOf().captchaEnabled
      ? [{ name: "g-recaptcha-response", value: token }]
      : []),
  ];
  const openCalendar = ({ field: { id } }: FormEntry, isOpen: boolean) => {
    if (isOpen !== (openDate === id)) {
      calendars.get(id)?.reset();
      openDate = isOpen ? id : undefined;
      draw();
    }
  };
  const calendarOf = (entry: FormEntry) => {
    const { id } = entry.field;
    const calendar =
      calendars.get(id) ??
      createCalendar({
        choose: (value) => state.change(entry, value),
        close: () => openCalendar(entry, false),
        redraw: draw,
        texts,
      });
    calendars.set(id, calendar);
    return calendar;
  };
  const fieldHost = (): FieldHost => ({
    act(entry, info) {
      void quietly(state.act(entry, info));
    },
    blur: state.blur,
    calendar: (entry, isOpen) =>
      calendarOf(entry).view(String(entry.value ?? ""), isOpen),
    change: state.change,
    chooseCountry: state.chooseCountry,
    countryOf: state.countryOf,
    focus: state.focus,
    isInvalid: (entry) =>
      entry.errors.length > 0 && (isAttempted || state.isSettled(entry)),
    isOpen: ({ field }) => field.id === openDate,
    key,
    openCalendar,
    options: options(),
    prepare(element, changed) {
      if (isCallable(page.jQuery)) {
        // jQuery tells only its own listeners about the changes that it makes.
        page.jQuery(element).on?.("change", (event) => {
          if (!("originalEvent" in event)) {
            changed();
          }
        });
      }
    },
    pressDate: (entry, event) =>
      calendarOf(entry).press(event, String(entry.value ?? "")),
    texts,
  });
  const rollup = (): ViewChild => {
    const isMissing = state
      .invalid()
      .some(({ errors }) =>
        errors.some((problem) => required.has(problem.key))
      );
    const isBlocked = state
      .invalid()
      .some(({ errors }) =>
        errors.some((problem) => problem.key === "manuallyBlockedEmailDomain")
      );
    const known =
      (isMissing && "MISSING_REQUIRED_FIELDS") ||
      (isBlocked && "BLOCKED_EMAIL") ||
      refusal?.key;
    const problem = known
      ? texts.text(`submissionErrors.${known}`, refusal?.message)
      : "";
    const text = problem || warning;
    return isAttempted && text !== "" && rollupView(options(), text, !problem);
  };
  const isThanking = () =>
    options().showInlineMessageInitially === true ||
    (phase === "sent" && !verdict.redirectUrl);
  const thanks = () =>
    thanksView(
      { formId, instanceId },
      textOf(verdict.inlineMessage) ||
        textOf(options().inlineMessage) ||
        textOf(formOf().inlineMessage) ||
        ""
    );
  const virality = () =>
    viralityView({
      app: hosts.app,
      height: viralHeight,
      isSubmitted: Boolean(formOf().inlineMessage) && phase === "sent",
      locale: texts.locale,
      mounted(element) {
        view.addEventListener(
          "message",
          ({ data, source }: MessageEvent<Value>) => {
            // SAFETY: The factory of this element creates frames.
            const { contentWindow } = element as HTMLIFrameElement;
            const { action, value } = fieldsOf(data);
            const height = Number(value);
            if (
              source === contentWindow &&
              action === "SET_IFRAME_HEIGHT" &&
              height > 0
            ) {
              viralHeight = Math.floor(height);
              draw();
            }
          },
          { signal }
        );
      },
      portalId,
    });
  const isLocked = () =>
    phase !== "open" || page.hsInEditor === true || signal.aborted;
  const readToken = async () => {
    if (!captcha || !formOf().captchaEnabled || token) {
      return;
    }
    const invisible = isInvisible();
    token = await captcha({
      action: "submit_form",
      isInvisible: invisible,
      siteKey: invisible ? siteKeys.invisible : siteKeys.visible,
    });
    captchaStatus = "PASSED";
  };
  const send = () => {
    const form = find();
    form?.dispatchEvent(
      new Event("hsvalidatedsubmit", { bubbles: true, cancelable: true })
    );
    const values = answers();
    emit("onFormSubmit", [elementOf(), values], values);
    emit("onBeforeFormSubmit", [elementOf(), values], values);
    if (form && !signal.aborted) {
      // SAFETY: The element with the ID of this instance is the form until it is sent.
      // A field named "submit" would hide the method of the element itself.
      HTMLFormElement.prototype.submit.call(form as HTMLFormElement);
    }
  };
  const submit = async () => {
    if (isLocked()) {
      return;
    }
    isAttempted = true;
    const invalid = state.invalid();
    if (invalid.length > 0) {
      draw();
      const problems = invalid.map(({ errors, field, value }) => ({
        errors: errors.map(
          ({ key: name, values }): InvalidField["errors"][number] =>
            values ? [name, values] : [name]
        ),
        id: field.id,
        value,
      }));
      emit(
        "onFormError",
        ["SUBMIT_ATTEMPT_WITH_VALIDATION_ERRORS", null, problems],
        problems
      );
      emit("onFormFailedValidation", [elementOf()]);
      return;
    }
    if (options().isTestPage) {
      setup = mergeOptions(setup, { showInlineMessageInitially: true });
      draw();
      return;
    }
    phase = "sending";
    try {
      await readToken();
    } catch (error) {
      phase = "open";
      throw error;
    }
    const extra = setup.callbacks.getExtraMetaDataBeforeSubmit?.();
    if (extra && Object.keys(extra).length > 0) {
      setup = {
        ...setup,
        values: { ...setup.values, extraSubmissionMetadata: extra },
      };
    }
    draw();
    later(signal, 0, send);
  };
  const formView = (): View => {
    const { captchaEnabled } = formOf();
    const { properties } = definition;
    const host = fieldHost();
    const groups = state.groups();
    const canReset =
      !isVisitorForgotten &&
      model.metaData.get("allowCookieReset") === "true" &&
      Object.keys(fieldsOf(properties)).length > 0;
    return {
      attributes: formAttributes({
        action: `${endpoint}/submissions/v3/public/submit/formsnext/multipart`,
        answerName,
        definition,
        instanceId,
        isRaw: isRaw(),
        isRightToLeft: texts.isRightToLeft,
        key,
        options: options(),
        style: styleOf(definition, fieldsOf(options().style)),
      }),
      children: [
        canReset &&
          resetView(texts, () => {
            isVisitorForgotten = true;
            state.reset();
          }),
        ...groupViews(host, model, groups),
        legalView(host, model, hasColumns(groups)),
        captchaEnabled === true && captchaView(token),
        rollup(),
        submitView(options(), submitText()),
        scopes().noBranding === false &&
          !options().isCMSModuleEmbed &&
          virality(),
        {
          attributes: { name: "hs_context", type: "hidden", value: context() },
          key: "context",
          tag: "input",
        },
        answerView(answerName),
      ],
      key: "form",
      on: {
        focusin() {
          if (!hasTouched) {
            hasTouched = true;
            track("trackFormInteraction");
          }
        },
        keypress(event) {
          // SAFETY: Only the keyboard causes this event.
          const { key: pressed } = event as KeyboardEvent;
          if (options().isEnterSubmitDisabled && pressed === "Enter") {
            event.preventDefault();
          }
        },
        submit(event) {
          event.preventDefault();
          void quietly(submit(), (failure) => console.error(failure));
        },
      },
      tag: "form",
    };
  };
  const content = () => [isThanking() ? thanks() : formView()];
  const dress = () => {
    const { css, cssRequired, isCMSModuleEmbed } = options();
    const style = styleOf(definition, fieldsOf(options().style));
    sheet.textContent = cssOf({
      css: isText(css) ? css : undefined,
      cssRequired: isText(cssRequired) ? cssRequired : undefined,
      id: own,
      isHosted: isCMSModuleEmbed === true,
      isRaw: isRaw(),
      style,
      theme: textOf(definition.themeCss) ?? "",
    });
    owner.head.append(sheet);
    const family = textOf(style.fontFamily);
    if (webFonts && family && !isRaw() && isWebFont(family)) {
      addFont(owner, family, signal);
    }
  };

  const finish = (data: Fields) => {
    phase = "sent";
    draw();
    const { automaticLinker, conversionId, formGuid } = data;
    const {
      __INTERNAL__CONTEXT: internal,
      inlineMessage,
      redirectUrl,
    } = options();
    if (inlineMessage && redirectUrl) {
      return;
    }
    const wanted = textOf(data.redirectUrl) ?? "";
    const address =
      wanted && automaticLinker ? withVisitor(wanted, visit()) : wanted;
    const submissionValues = Object.fromEntries(
      answers().map(({ name, value }) => [name, value])
    );
    const detail = { redirectUrl: address, submissionValues };
    emit("onFormSubmitted", [elementOf(), detail], {
      ...detail,
      conversionId,
      formGuid,
    });
    if (address && !fieldsOf(internal).disableRedirect) {
      // A page from the browser's memory would still show the sent form.
      window.addEventListener(
        "pageshow",
        ({ persisted }) => {
          if (persisted) {
            location.reload();
          }
        },
        { signal }
      );
      // The page may have refused while it heard of the answer.
      const isKnown = visitor.isAllowed() && !signal.aborted;
      openAddress(isKnown ? address : wanted);
    }
  };
  /** Copies of one form share the name of their frames, and the browser picks one. */
  const isAnswerFrame = (source: MessageEvent["source"]) =>
    [...owner.querySelectorAll("iframe")].some(
      ({ contentWindow, name }) =>
        name === answerName && contentWindow === source
    );
  const refuse = (data: Fields) => {
    refusal = refusalOf(data) ?? refusal;
    const problems = fieldRefusals(data);
    for (const { id, problem } of problems) {
      const entry = model.entries.get(id);
      if (entry) {
        entry.errors = [...entry.errors, problem];
      }
    }
    phase = "open";
    token = "";
    draw();
    fail("SUBMISSION_FAILURE", { data, response: {} });
    if (data.formSubmissionError === captchaProblem) {
      fail(captchaProblem, { data, response: {} });
    }
  };
  const receive = ({ data, isAccepted, warning: text }: FormVerdict) => {
    if (!isAccepted) {
      refuse(data);
      return;
    }
    warning = text || warning;
    verdict = data;
    report("SUBMISSION_SUCCESS");
    if (text) {
      draw();
      later(signal, 3000, () => finish(data));
    } else {
      finish(data);
    }
  };

  /** Read the description of the form, and start again with its fields. */
  const describe = (next: Fields) => {
    report(
      metaOf(fieldsOf(next.form).metaData).has("definitionS3WriteDate")
        ? "FALLBACK_DEFINITION_SUCCESS"
        : "DEFINITION_SUCCESS"
    );
    emit("onFormDefinitionFetchSuccess", [next]);
    definition = next;
    const { ignoreCurrentValues, properties } = options();
    model = buildModel(
      next,
      ignoreCurrentValues
        ? {}
        : { ...fieldsOf(next.properties), ...fieldsOf(properties) },
      readQuery(location.search)
    );
    state = createFormState({
      emailHost: { endpoint, formId, portalId, signal },
      isLive: fieldsOf(next.portalSetting).enableLiveValidation !== false,
      model,
      options,
      redraw: draw,
      report,
    });
    calendars.clear();
    captchaStatus = formOf().captchaEnabled ? "NOT_LOADED" : "NOT_APPLICABLE";
    state.checkAll();
  };
  /** Prepare the texts of a language and run a task, at once if nothing has to load. */
  const withTexts = (task: () => void) => {
    const { locale, translations } = options();
    const wanted = chooseLocale(textOf(locale), model.metaData.get("lang"));
    const run = () => {
      if (!signal.aborted) {
        texts = createTexts(wanted, fieldsOf(translations));
        calendars.clear();
        task();
      }
    };
    const load = async () => {
      await loadTexts(wanted);
      run();
    };
    if (hasTexts(wanted)) {
      run();
    } else {
      void quietly(load());
    }
  };
  const restyle = () => {
    dress();
    draw();
  };
  const announce = () => {
    emit("onReady", [elementOf()]);
    if (!handle.isFormReady) {
      handle.isFormReady = true;
      emit("onFormReady", [elementOf()]);
    }
    emit("onBeforeValidationInit", [elementOf()]);
    track("trackFormView");
    report("RENDER_SUCCESS");
    const form = find();
    if (form) {
      whenSeen(form, signal, () => track("trackFormVisible"));
    }
    if (formOf().captchaEnabled && !captcha) {
      later(signal, 15_000, () => {
        captchaStatus = "LOAD_TIMEOUT";
        draw();
      });
    }
  };
  const appear = () => {
    dress();
    show(content);
    rendered = performance.now();
    // Without fields, there is no form to announce.
    if (!options().showInlineMessageInitially) {
      // The caller of `create()` gets time to add listeners.
      later(signal, 0, announce);
    }
  };
  const setContext = (more: Partial<FormOptions>) => {
    setup = mergeOptions(setup, more);
    withTexts(restyle);
  };

  signal.addEventListener(
    "abort",
    () => {
      sheet.remove();
    },
    { once: true }
  );
  view.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<Value>) => {
      const answer = readVerdict(data, formId, formInstanceId);
      if (
        answer &&
        phase === "sending" &&
        isAnswerFrame(source) &&
        origin === new URL(endpoint, location.href).origin
      ) {
        receive(answer);
      }
    },
    { signal }
  );
  control.attach({
    context: () => joinOptions(setup),
    element: elementOf,
    hasField: (id) => model.entries.has(id),
    metaData: (name) => model.metaData.get(name),
    setContext,
    setDefinition(next) {
      describe(next);
      withTexts(restyle);
    },
    setError(error) {
      emit("onFormDefinitionFetchError", [elementOf(), error]);
      const { eventType, response } =
        error instanceof FormRequestError ? error : {};
      failRendering(eventType ?? "DEFINITION_FAILURE", error, response?.data);
    },
    setValue(id, value) {
      const entry = model.entries.get(id);
      if (entry) {
        // SAFETY: Pages pass what a visitor could enter in this field.
        state.set(entry, value as FormValue);
      }
    },
  });
  describe(first);
  visitor.onChange(draw, signal);
  emit("onBeforeFormInit", [joinOptions(setup)]);
  withTexts(appear);
};
