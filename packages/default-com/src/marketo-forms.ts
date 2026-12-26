import { isCallable } from "@ownside/core/callable";
import { exposeGlobal } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { mergeAnswers } from "./answers.js";
import { idOf, isForm, isIgnored, isWithin, secretNames } from "./form-dom.js";
import { kindOf } from "./form-fields.js";
import type { FormIdentity } from "./form-identity.js";
import { stampOf } from "./form-identity.js";
import {
  isPixelId,
  isSameForm,
  marketoId,
  marketoName,
  marketoNumber,
} from "./form-ids.js";
import type { FormMatcher } from "./form-matching.js";
import { marksOf } from "./form-routes.js";
import type { Released } from "./page-submit.js";
import { redirectTo } from "./scheduler-links.js";
import type { VendorFormOptions } from "./vendor-forms.js";

type Success = (values: Fields, followUpUrl: string) => boolean | undefined;
interface MarketoForm {
  getFormElem: () => ArrayLike<HTMLFormElement>;
  getId?: () => number | string;
  offSuccess?: (handler?: Success) => MarketoForm;
  onSuccess: (handler?: Success) => MarketoForm;
  submit?: (handler?: Success) => MarketoForm;
}
declare global {
  interface Window {
    MktoForms2?: { whenReady: (ready: (form: MarketoForm) => void) => void };
  }
}
const mostWaiting = 50;

const elementOf = (form: MarketoForm) => {
  try {
    const { 0: element } = form.getFormElem();
    return isForm(element) ? element : null;
  } catch {
    return null;
  }
};
/** An ID of an embed that Marketo has numbered again, as in `mktoForm_12_3`. */
const isLeftover = (id: string) =>
  marketoNumber(id) !== undefined && id !== marketoName(id);
const plainSource = (id: string) => {
  if (isPixelId(id)) {
    return "stamp";
  }
  if (marketoNumber(id) === undefined) {
    return;
  }
  return isLeftover(id) ? "leftover" : "get_id";
};
interface Tracker {
  /** Handlers that the page had added before. */
  known: number;
  listen: (handler: Success) => void;
  wasVetoed: () => boolean;
}
const trackers = new WeakMap<MarketoForm, Tracker>();

/** Marketo's API does not list its handlers. They show while it removes one. */
const registeredHandlers = (form: MarketoForm) => {
  const { filter } = Array.prototype;
  let found: Success[] = [];
  const { spy } = {
    spy(this: Success[], ...args: Parameters<Success[]["filter"]>) {
      if (found.length === 0 && this.every(isCallable)) {
        found = [...this];
      }
      return filter.apply(this, args);
    },
  };
  const undo = exposeGlobal(Array.prototype, "filter", spy);
  try {
    form.offSuccess?.(() => true);
  } catch {
    found = [];
  } finally {
    undo();
  }
  return found;
};
/** Notice whether one of the page's own handlers stops the visitor's way on. */
const trackVetoes = (form: MarketoForm): Tracker => {
  const wrapped = new Map<Success, Success>();
  let isVetoed = false;
  let isRunning = false;
  const begin = () => {
    if (!isRunning) {
      isRunning = true;
      isVetoed = false;
      queueMicrotask(() => {
        isRunning = false;
      });
    }
  };
  const wrap = (handler: Success) => {
    const known = wrapped.get(handler);
    if (known) {
      return known;
    }
    const watched: Success = (values, followUpUrl) => {
      begin();
      const result = handler(values, followUpUrl);
      isVetoed ||= result === false;
      return result;
    };
    wrapped.set(handler, watched);
    return watched;
  };
  const add = form.onSuccess.bind(form);
  const remove = form.offSuccess?.bind(form);
  const submit = form.submit?.bind(form);
  const handlers = remove ? registeredHandlers(form) : [];
  for (const handler of handlers) {
    remove?.(handler);
    add(wrap(handler));
  }
  form.onSuccess = (handler) => {
    if (handler) {
      return add(wrap(handler));
    }
    wrapped.clear();
    return add();
  };
  if (remove) {
    form.offSuccess = (handler) =>
      handler ? remove(wrapped.get(handler) ?? handler) : remove();
  }
  if (submit) {
    form.submit = (handler) => (handler ? submit(wrap(handler)) : submit());
  }
  return {
    known: handlers.length,
    listen(handler) {
      add((values, followUpUrl) => {
        begin();
        return handler(values, followUpUrl);
      });
    },
    wasVetoed: () => isVetoed,
  };
};
/** Forms outlive a client, so each one is prepared only once. */
const trackerOf = (form: MarketoForm) => {
  const known = trackers.get(form);
  if (known) {
    return known;
  }
  const tracker = trackVetoes(form);
  trackers.set(form, tracker);
  return tracker;
};

const goTo = (address: string): Released => {
  const url = URL.canParse(address, location.href)
    ? new URL(address, location.href).href
    : "";
  return url && redirectTo(url)
    ? { isResumed: true, mechanism: "thank_you_url" }
    : { isResumed: false, reason: "no_thank_you_url" };
};

interface MarketoFormOptions extends VendorFormOptions {
  identity: FormIdentity;
  matcher: FormMatcher;
}
interface Sent {
  /** Where the ID comes from, if it is not one of Default's. */
  isLeftover: boolean;
  id: string;
  usesApi: boolean;
}
const sourceOf = (sentId: string, element: HTMLFormElement, sent: Sent) => {
  if (isPixelId(sentId) || marketoNumber(sentId) === undefined) {
    return plainSource(sentId);
  }
  if (isLeftover(idOf(element)) || isLeftover(sent.id)) {
    return "leftover";
  }
  return sent.usesApi && sent.id === sentId ? "get_id" : plainSource(sentId);
};
/** Follow the forms of Marketo's Forms 2.0 API. */
export const marketoForms = (options: MarketoFormOptions) => {
  const { identity, matcher, router, scope, signal, submitter } = options;
  const attached = new WeakSet<MarketoForm>();
  let waiting: MarketoForm[] = [];
  let isStarted = false;

  const identify = (element: HTMLFormElement, form: MarketoForm): Sent => {
    const domId = idOf(element);
    const apiId = marketoId(form.getId?.() ?? "");
    const found = identity.submissionId(element, "marketo");
    const isOwn = (id: string): Sent => ({
      id,
      isLeftover: isLeftover(id),
      usesApi: false,
    });
    if (found && found !== marketoName(domId)) {
      return isOwn(found);
    }
    if (found && marketoNumber(found) === undefined) {
      const known = matcher.knownIds();
      const isKnown =
        apiId !== undefined &&
        !known.includes(found) &&
        known.some((id) => isSameForm(id, apiId)) &&
        !matcher.isUnclear(apiId);
      if (!isKnown) {
        return { ...isOwn(found), isLeftover: false };
      }
    }
    return {
      id: apiId ?? marketoName(found || domId || "unnamed"),
      isLeftover: isLeftover(domId) || isLeftover(found || domId),
      usesApi: apiId !== undefined,
    };
  };
  const onSuccess = (
    form: MarketoForm,
    element: HTMLFormElement,
    tracker: Tracker | undefined,
    values: Fields,
    followUpUrl: string
  ) => {
    if (signal.aborted || !submitter.isOpen || !isWithin(scope, element)) {
      return;
    }
    const sent = identify(element, form);
    const kind = "marketo";
    const marks = marksOf(element);
    if (isIgnored(element) || !submitter.allows({ id: sent.id, kind, marks })) {
      return;
    }
    const refusal =
      marks.length > 0 ? undefined : router.refuse([sent.id, idOf(element)]);
    if (refusal) {
      router.skipped(sent.id, refusal);
      return;
    }
    const isImplicit = isPixelId(sent.id) && sent.id !== stampOf(element);
    const match = identity.scheduler(
      element,
      isImplicit ? undefined : sent.id,
      kind
    );
    const id = identity.rename(sent.id, match);
    const unread = secretNames(element);
    void submitter.submit(
      {
        details: {},
        id,
        kind,
        marks,
        responses: mergeAnswers(
          Object.entries(values).filter(([name]) => !unread.has(name))
        ),
      },
      {
        isScheduler: match.isEnabled,
        metadata: {
          formId: id,
          marketo_identity_source: sourceOf(id, element, sent),
        },
        release: match.isEnabled
          ? {
              facts: {
                capture_trigger: "marketo_success",
                listener: kind,
                marketo_success_callback_count: tracker?.known,
                marketo_veto_tracking_failed: tracker ? undefined : true,
              },
              resume: () =>
                tracker?.wasVetoed()
                  ? { isResumed: false, reason: "marketo_vetoed" }
                  : goTo(followUpUrl),
            }
          : undefined,
        warmupId: identity.submissionId(element, kindOf(element)) || undefined,
      }
    );
    return match.isEnabled ? false : undefined;
  };
  const attach = (form: MarketoForm) => {
    const element = elementOf(form);
    if (!element || attached.has(form)) {
      return;
    }
    attached.add(form);
    let tracker: Tracker | undefined;
    try {
      tracker = trackerOf(form);
    } catch {
      // A form with another API can still report its submissions.
    }
    const handler: Success = (values, followUpUrl) =>
      onSuccess(form, element, tracker, values, followUpUrl);
    if (tracker) {
      tracker.listen(handler);
    } else {
      form.onSuccess(handler);
    }
  };
  return {
    /** Look for Marketo's script, and for forms that had to wait for a policy. */
    refresh() {
      const { MktoForms2: api } = window;
      if (!isStarted && api && isCallable(api.whenReady)) {
        isStarted = true;
        api.whenReady((form) => {
          if (signal.aborted) {
            return;
          }
          if (submitter.isOpen) {
            attach(form);
          } else {
            waiting = [
              ...waiting.filter(
                (other) => other !== form && elementOf(other)?.isConnected
              ),
              form,
            ].slice(-mostWaiting);
          }
        });
      }
      if (submitter.isOpen) {
        const ready = waiting.filter((form) => elementOf(form)?.isConnected);
        waiting = [];
        for (const form of ready) {
          attach(form);
        }
      }
    },
  };
};
export type MarketoForms = ReturnType<typeof marketoForms>;
