import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import {
  describeChange,
  fieldNameOf,
  isEmailField,
  readAnswers,
} from "./answers.js";
import type { Diagnostics } from "./diagnostics.js";
import {
  controlsOf,
  directForm,
  formOf,
  idOf,
  instanceOf,
  isControl,
  isElement,
  isForm,
  isIgnored,
  isInput,
  isShadow,
  isWithin,
  secretNames,
  shadowOf,
  submitterOf,
  submittersOf,
} from "./form-dom.js";
import type { Submitter } from "./form-dom.js";
import { describeForm, fieldsOfForm, kindOf } from "./form-fields.js";
import type { FormIdentity, SchedulerMatch } from "./form-identity.js";
import { marksOf } from "./form-routes.js";
import type { FormRouter } from "./form-routes.js";
import type { PageForm, PageSubmitter, Released } from "./page-submit.js";
import { parseUrl } from "./protocol.js";
import type { TreeTracker } from "./trees.js";

const typed = new Set([
  "email",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "url",
]);
const dated = new Set(["date", "datetime-local", "month", "time", "week"]);
const passive = ["change", "focus", "focusout", "paste"];
const shadowed = ["change", "focusout", "paste"];
const gateNames = ["page", "pass", "path"];
const noValues = new Set(["button", "file", "image", "reset", "submit"]);

/** Forms that belong to widgets of other companies. */
const isWidget = (form: HTMLFormElement) => {
  const url = parseUrl(form.getAttribute("action") ?? "", form.baseURI);
  const { hostname = "", pathname = "" } = url ?? {};
  return (
    (form.hasAttribute("action") &&
      /^(?:www\.)?facebook\.com$/u.test(hostname) &&
      /^\/tr\/?$/u.test(pathname)) ||
    idOf(form) === "goog-gt-votingForm" ||
    (hostname === "translate.googleapis.com" &&
      pathname === "/translate_voting")
  );
};
/** A form that only unlocks a protected page. */
export const isGate = (form: HTMLFormElement) => {
  const controls = controlsOf(form).filter(
    ({ name, type }) => name && (type === "password" || !noValues.has(type))
  );
  const names = new Set(controls.map(({ name }) => name));
  return (
    names.size === gateNames.length &&
    gateNames.every((name) => names.has(name)) &&
    controls.some(({ name, type }) => name === "pass" && type === "password")
  );
};
export const isForeignForm = (form: HTMLFormElement) =>
  isWidget(form) || isIgnored(form) || isGate(form);

const isEnter = (event: KeyboardEvent) =>
  event.key === "Enter" &&
  !event.isComposing &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey;
/** Enter chooses a suggestion in these fields instead of submitting. */
const isSuggesting = (input: HTMLInputElement) => {
  let element: Element | null = input;
  while (element) {
    if (element.role?.toLowerCase() === "combobox") {
      return true;
    }
    element = element.parentElement;
  }
  return input.hasAttribute("list") || input.ariaExpanded === "true";
};
const isInvalid = (form: HTMLFormElement, button: Submitter | undefined) =>
  !form.hasAttribute("novalidate") &&
  !button?.formNoValidate &&
  controlsOf(form).some((field) => field.willValidate && !field.validity.valid);
/** Browsers submit a form without a button only if it has one such field. */
const hasManyFields = (form: HTMLFormElement) =>
  controlsOf(form).filter(
    (field) =>
      isInput(field) && (typed.has(field.type) || dated.has(field.type))
  ).length > 1;
/**
 * Read the answers of a form without its passwords. Both happen at once, because
 * the page can clear or change the form as soon as its own handlers run.
 */
const responsesOf = (form: HTMLFormElement, button: Submitter | undefined) => {
  const hidden = secretNames(form);
  const data = button ? new FormData(form, button) : new FormData(form);
  return readAnswers([...data].filter(([name]) => !hidden.has(name)));
};

/** Notice whether the page itself cancels a submission that was cancelled here. */
const watchCancel = (
  signal: AbortSignal,
  form: HTMLFormElement,
  event: Event
) => {
  let isCancelled = false;
  const { onsubmit } = form;
  const own = Object.getOwnPropertyDescriptor(event, "preventDefault");
  const prevent = event.preventDefault.bind(event);
  Object.defineProperty(event, "preventDefault", {
    configurable: true,
    value: () => {
      isCancelled = true;
      prevent();
    },
  });
  const handler = onsubmit
    ? function handleSubmit(this: GlobalEventHandlers, submit: SubmitEvent) {
        const result: boolean | null | undefined = onsubmit.call(this, submit);
        isCancelled ||= result === false;
        return result;
      }
    : undefined;
  if (handler) {
    // Only the property can see that the page returned false.
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- replaces the page's own handler for one event
    form.onsubmit = handler;
  }
  const restore = () => {
    if (own) {
      Object.defineProperty(event, "preventDefault", own);
    } else {
      Reflect.deleteProperty(event, "preventDefault");
    }
    if (handler && form.onsubmit === handler) {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- puts the page's own handler back
      form.onsubmit = onsubmit;
    }
  };
  later(signal, 0, restore);
  signal.addEventListener("abort", restore, { once: true });
  return () => isCancelled;
};

const idsOf = (form: HTMLFormElement) => [
  idOf(form),
  form.dataset.formId,
  form.dataset.defaultFormId,
];
const stop = (event: Event) => {
  event.stopPropagation();
  event.stopImmediatePropagation();
};
/** What the form catalog wants to know about submissions. */
export interface SubmitWatcher {
  prepare: (form: HTMLFormElement) => (() => void) | undefined;
  submitted: (form: HTMLFormElement) => void;
}
interface Capture {
  button?: Submitter | undefined;
  responses?: Fields | undefined;
  match?: SchedulerMatch;
  mode?: "deferred" | "immediate";
  trigger: "enter_fallback" | "native_submit";
}
interface HtmlFormOptions {
  catalog: SubmitWatcher;
  diagnostics: Diagnostics;
  identity: FormIdentity;
  router: FormRouter;
  scope: ParentNode;
  signal: AbortSignal;
  submitter: PageSubmitter;
  trees: TreeTracker;
}

/** Follow the submissions and fields of ordinary forms. */
export const htmlForms = ({
  catalog,
  diagnostics,
  identity,
  router,
  scope,
  signal,
  submitter,
  trees,
}: HtmlFormOptions) => {
  const attached = new WeakSet<Document | ShadowRoot>();
  const captured = new WeakSet<HTMLFormElement>();
  const waiting = new WeakSet<HTMLFormElement>();
  const suppressed = new WeakSet<HTMLFormElement>();
  const filtered = new WeakSet<HTMLFormElement>();
  const claimed = new WeakSet<Event>();
  /** Forms that go on after Default's answer, and whether others may see it. */
  const replays = new Map<HTMLFormElement, boolean>();

  const isWanted = (form: HTMLFormElement) =>
    marksOf(form).length > 0 || !router.refuse(idsOf(form));
  const noteFilter = (form: HTMLFormElement) => {
    const reason = router.refuse(idsOf(form));
    if (reason && !filtered.has(form)) {
      filtered.add(form);
      router.skipped(idOf(form) || form.getAttribute("name"), reason);
    }
  };
  const isOnPage = (form: HTMLFormElement) =>
    submitter.allows({
      id: identity.submissionId(form),
      kind: kindOf(form),
      marks: marksOf(form),
    });
  /** Whether a form is left out, or only refused by the page's filter. */
  const stateOf = (form: HTMLFormElement) => {
    if (!isOnPage(form) || kindOf(form) !== "html") {
      return "skipped";
    }
    if (!isWanted(form)) {
      return "filtered";
    }
    return isForeignForm(form) ? "skipped" : "open";
  };
  const describe = (form: HTMLFormElement): PageForm => ({
    details: describeForm(form),
    id: identity.submissionId(form) || undefined,
    instance: instanceOf(form),
    kind: "html",
    marks: marksOf(form),
    responses: undefined,
  });

  /** Submit the form again. The browser may still refuse it. */
  const replay = (
    form: HTMLFormElement,
    button: Submitter | undefined,
    isQuiet: boolean
  ): Released => {
    const { requestSubmit, submit } = HTMLFormElement.prototype;
    replays.set(form, isQuiet);
    try {
      const current = submitterOf(form, button);
      requestSubmit.call(form, current);
      return replays.has(form)
        ? { isResumed: false, reason: "validation_blocked" }
        : { isResumed: true, mechanism: "request_submit" };
    } catch {
      submit.call(form);
      return { isResumed: true, mechanism: "form_submit" };
    } finally {
      replays.delete(form);
    }
  };
  const remember = (form: HTMLFormElement) => {
    captured.add(form);
    later(signal, 0, () => captured.delete(form));
  };
  const capture = (
    form: HTMLFormElement,
    event: Event,
    {
      button,
      match = identity.scheduler(form),
      mode,
      responses = responsesOf(form, button),
      trigger,
    }: Capture
  ) => {
    const { isEnabled } = match;
    const isHeld = isEnabled && !event.defaultPrevented;
    if (isEnabled) {
      event.preventDefault();
    }
    const wasCancelled = isHeld ? watchCancel(signal, form, event) : undefined;
    const described = describe(form);
    const metadata: Fields = {
      enter_fallback_mode: mode,
      form_root: shadowOf(form) ? "shadow" : "document",
      html_capture_trigger: trigger,
      scheduler_matched: isEnabled,
    };
    void submitter.submit(
      {
        ...described,
        id: identity.rename(described.id ?? "", match) || undefined,
        responses,
      },
      {
        isScheduler: isEnabled,
        metadata,
        release: wasCancelled && {
          facts: { capture_trigger: trigger, listener: "html" },
          resume: () =>
            wasCancelled()
              ? { isResumed: false, reason: "page_cancelled" }
              : replay(form, button, trigger === "native_submit"),
        },
        warmupId: described.id,
      }
    );
  };

  const onSubmit = (form: HTMLFormElement, event: Event) => {
    const isQuiet = replays.get(form);
    if (isQuiet !== undefined) {
      replays.delete(form);
      if (isQuiet) {
        event.stopImmediatePropagation();
      }
      return;
    }
    catalog.submitted(form);
    if (!submitter.isOpen || !isOnPage(form)) {
      return;
    }
    if (captured.has(form)) {
      if (identity.scheduler(form).isEnabled) {
        event.preventDefault();
      }
      return;
    }
    if (waiting.has(form)) {
      remember(form);
    }
    const state = stateOf(form);
    if (state === "filtered") {
      noteFilter(form);
    }
    if (state === "open") {
      // SAFETY: Browsers dispatch this event as a SubmitEvent. Others lack the field.
      const button = submitterOf(form, (event as SubmitEvent).submitter);
      capture(form, event, { button, trigger: "native_submit" });
    }
  };
  /** Pages that handle Enter themselves cancel the browser's own submission. */
  const waitForPage = (
    form: HTMLFormElement,
    event: Event,
    match: SchedulerMatch,
    button: Submitter | undefined
  ) => {
    const isCaptured = submitter.isOpen && stateOf(form) === "open";
    const finish = catalog.prepare(form);
    if (submitter.isOpen && stateOf(form) === "filtered") {
      later(signal, 0, () => {
        if (event.defaultPrevented) {
          noteFilter(form);
        }
      });
    }
    if (!isCaptured && !finish) {
      return;
    }
    waiting.add(form);
    const responses = isCaptured ? responsesOf(form, button) : undefined;
    later(signal, 0, () => {
      waiting.delete(form);
      if (captured.has(form) || !event.defaultPrevented) {
        return;
      }
      if (!form.isConnected || fieldsOfForm(form).length === 0) {
        finish?.();
      }
      if (responses && submitter.isOpen) {
        remember(form);
        const mode = "deferred";
        capture(form, event, {
          match,
          mode,
          responses,
          trigger: "enter_fallback",
        });
      }
    });
  };
  const onEnter = (event: KeyboardEvent) => {
    const { target } = event;
    if (!isInput(target) || !typed.has(target.type) || isSuggesting(target)) {
      return;
    }
    const form = directForm(target);
    if (!form || !isWithin(scope, form)) {
      return;
    }
    if (event.repeat) {
      if (submitter.isOpen && suppressed.has(form)) {
        event.preventDefault();
        stop(event);
      }
      return;
    }
    const match = identity.scheduler(form);
    const [button] = submittersOf(form);
    if (button?.matches(":disabled")) {
      if (submitter.isOpen) {
        diagnostics.enterSkipped(match.isEnabled);
      }
      return;
    }
    if (captured.has(form) || isInvalid(form, button)) {
      return;
    }
    if (submitter.isOpen && match.isEnabled && stateOf(form) === "open") {
      stop(event);
      suppressed.add(form);
      remember(form);
      catalog.submitted(form);
      const mode = "immediate";
      capture(form, event, { button, match, mode, trigger: "enter_fallback" });
      return;
    }
    if (button || !hasManyFields(form)) {
      waitForPage(form, event, match, button);
    }
  };
  const onChange = (event: Event) => {
    const { target, type } = event;
    if (!submitter.isOpen || !isElement(target)) {
      return;
    }
    const isField =
      isControl(target) || target.matches('div[contenteditable="true"]');
    const form = isField ? formOf(target) : undefined;
    if (
      !form ||
      !isWithin(scope, form) ||
      isIgnored(form) ||
      isIgnored(target) ||
      !isOnPage(form)
    ) {
      return;
    }
    if (!isWanted(form)) {
      noteFilter(form);
      return;
    }
    const name = fieldNameOf(target, form);
    if (
      claimed.has(event) ||
      (type === "change" && isEmailField(target, name))
    ) {
      return;
    }
    claimed.add(event);
    const isEmail = isInput(target) && target.type === "email";
    void submitter.touched(
      { ...describe(form), kind: kindOf(form) },
      describeChange(form, target, type),
      name ? { isEmail, name } : undefined
    );
  };

  const onKey = (event: Event) => {
    if (!("key" in event)) {
      return;
    }
    // SAFETY: Only keyboard events have a key in these listeners.
    const press = event as KeyboardEvent;
    if (!isEnter(press)) {
      return;
    }
    if (press.type === "keydown") {
      onEnter(press);
      return;
    }
    const { target } = press;
    const form = isElement(target) ? directForm(target) : undefined;
    if (form) {
      suppressed.delete(form);
    }
  };
  /** Events from a shadow root also pass its document, with another target. */
  const attach = (root: Document | ShadowRoot) => {
    if (attached.has(root)) {
      return;
    }
    attached.add(root);
    const own =
      <Kind extends Event>(handle: (event: Kind) => void) =>
      (event: Kind) => {
        const { target } = event;
        if (isElement(target) && target.getRootNode() === root) {
          handle(event);
        }
      };
    const options = { capture: true, signal };
    root.addEventListener(
      "submit",
      own((event) => {
        const { target } = event;
        if (isForm(target) && isWithin(scope, target)) {
          onSubmit(target, event);
        }
      }),
      options
    );
    root.addEventListener("keydown", own(onKey), options);
    root.addEventListener("keyup", own(onKey), options);
    const capturesFields = isShadow(root);
    for (const type of capturesFields ? shadowed : passive) {
      root.addEventListener(type, own(onChange), {
        capture: capturesFields,
        passive: true,
        signal,
      });
    }
  };
  trees.listen(attach);
  return {
    /** Listen in documents that appeared since the last call. */
    refresh() {
      for (const document of trees.documents()) {
        attach(document);
        for (const tree of trees.treesOf(document)) {
          attach(tree);
        }
      }
    },
  };
};
export type HtmlForms = ReturnType<typeof htmlForms>;
