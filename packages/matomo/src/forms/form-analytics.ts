import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import { isText } from "@ownside/core/values";

import type { Matomo } from "../matomo.js";
import { createId, PluginTrackers, runAsyncInit } from "../plugin-host.js";
import { TrackerSwitch } from "../tracker-switch.js";
import type { Tracker } from "../tracker.js";
import type { PluginContext, Scalar } from "../types.js";
import { encode } from "../url.js";
import { FormTracker, isIgnored } from "./form-tracker.js";

interface Submission {
  form?: Element;
  submissionType?: string;
}
interface GravityGlobals extends Window {
  gform?: {
    submission?: { SUBMISSION_TYPE_SUBMIT?: string };
    utils?: {
      addAsyncFilter?: (
        name: string,
        filter: (submission: Submission) => Submission
      ) => void;
    };
  };
}
const host = (): GravityGlobals => window;

const forms = "form, [data-piwik-form], [data-matomo-form]";
const defaultDelay = 30_000;
const mostRequests = 500;
const rescanDelay = 700;

/** Measure how visitors use forms. Pages see it as Matomo.FormAnalytics. */
export class FormAnalytics {
  readonly #matomo: Matomo;
  readonly #known = new Map<Element, FormTracker>();
  readonly signal: AbortSignal;
  readonly trackers: PluginTrackers;
  delay = defaultDelay;
  #enabled = true;
  #followsGravity = false;
  #isStarted = false;
  #mostRequests = mostRequests;

  constructor(matomo: Matomo) {
    this.#matomo = matomo;
    this.signal = matomo.signal;
    this.trackers = new PluginTrackers(matomo);
  }

  /** Send parameters to every tracker. Those without a value are left out. */
  send(pairs: readonly (readonly [string, Scalar])[]) {
    if (!this.#enabled) {
      return;
    }
    const request = [...pairs, ["ca", 1] as const]
      .filter(([, value]) => value !== null)
      .map(([name, value]) => `${name}=${encode(value)}`)
      .join("&");
    for (const tracker of this.trackers.list) {
      const settings = tracker.FormAnalytics;
      if (settings?.isEnabled() && settings.requests <= this.#mostRequests) {
        tracker.queueRequest(request);
        settings.requests += 1;
      }
    }
  }

  #find(form: Element) {
    if (!this.#enabled) {
      return;
    }
    let tracker = this.#known.get(form);
    if (!tracker) {
      if (isIgnored(form)) {
        return;
      }
      tracker = new FormTracker(this, form);
      this.#known.set(form, tracker);
    }
    tracker.scanForFields();
    return tracker;
  }

  /** Measure an element as a form. */
  trackForm(form: Element) {
    const tracker = this.#find(form);
    if (tracker?.shouldBeTracked()) {
      tracker.trackInitialFormView();
    }
    return tracker;
  }

  scanForForms(root: Document | Element = document) {
    for (const form of root.querySelectorAll(forms)) {
      this.trackForm(form);
    }
  }

  #closest(element: Element) {
    for (
      let current: Element | null = element;
      current;
      current = memberOf(current, "parentElement")
    ) {
      const tracker = this.#known.get(current);
      if (tracker) {
        return tracker;
      }
    }
  }

  trackFormSubmit(element: Element) {
    this.#closest(element)?.trackFormSubmit();
  }

  /** Report a conversion for a form on this page, or for a form by name and ID. */
  trackFormConversion(form?: Element | string | null, id?: string | null) {
    if (form instanceof Element) {
      this.#closest(form)?.trackFormConversion();
    } else if (isText(form) || isText(id)) {
      this.send([
        ["fa_vid", createId()],
        ["fa_id", id],
        ["fa_name", form],
        ["fa_co", 1],
      ]);
    }
  }

  /** Gravity Forms submits without a submit event. */
  readonly #followGravity = () => {
    const add = host().gform?.utils?.addAsyncFilter;
    if (this.#followsGravity || !add) {
      return;
    }
    this.#followsGravity = true;
    add("gform/submission/pre_submission", (submission) => {
      const { form, submissionType } = submission;
      const type = host().gform?.submission;
      if (
        form &&
        type &&
        submissionType === type.SUBMISSION_TYPE_SUBMIT &&
        !this.signal.aborted
      ) {
        this.#find(form)?.trackFormSubmit();
      }
      return submission;
    });
  };

  readonly #scanWhenReady = () => {
    const scan = () => {
      if (this.trackers.list.length > 0) {
        this.scanForForms();
      }
    };
    this.#matomo.DOM.onReady(scan);
    this.#matomo.DOM.onLoad(scan);
  };

  /** Matomo starts looking for forms once the page's queue has run. */
  start() {
    this.#mostRequests = mostRequests;
    runAsyncInit("FormAnalytics");
    this.#isStarted = true;
    document.addEventListener(
      "gform/theme/scripts_loaded",
      this.#followGravity,
      { signal: this.signal }
    );
    this.#followGravity();
    this.#scanWhenReady();
    this.#matomo.on("TrackerAdded", () => {
      later(this.signal, rescanDelay, this.#scanWhenReady);
    });
  }

  setUp(tracker: Tracker) {
    tracker.FormAnalytics ??= new TrackerSwitch(() => this.#enabled);
  }

  /** Report the forms of a page together with the page view. */
  describeViews({ tracker }: PluginContext) {
    if (!tracker?.FormAnalytics?.isEnabled()) {
      return "";
    }
    const views = Array.from(
      document.querySelectorAll(forms),
      (form, index) => {
        const found = this.#find(form);
        if (!found?.shouldBeTracked() || found.hasViewFor(tracker)) {
          return "";
        }
        found.addView(tracker);
        const pairs = [
          ["fa_vid", found.formViewId],
          ["fa_id", found.formId],
          ["fa_name", found.formName],
          ["fa_fv", "1"],
        ] as const;
        return pairs
          .filter(([, value]) => value !== null)
          .map(([name, value]) => `&fa_fp[${index}][${name}]=${encode(value)}`)
          .join("");
      }
    ).join("");
    return views && `&fa_pv=1${views}`;
  }

  leave() {
    for (const form of this.#known.values()) {
      form.leave();
    }
  }

  disableFormAnalytics() {
    this.#enabled = false;
  }
  enableFormAnalytics() {
    this.#enabled = true;
  }
  isFormAnalyticsEnabled() {
    return this.#enabled;
  }

  setMatomoTrackers(trackers: Tracker | Tracker[] | null) {
    this.trackers.choose(trackers);
    if (trackers && this.#isStarted) {
      this.#scanWhenReady();
    }
  }
  setPiwikTrackers(trackers: Tracker | Tracker[] | null) {
    this.setMatomoTrackers(trackers);
  }

  /** Wait this many milliseconds after a change before sending it. */
  setTrackingTimer(milliseconds: number) {
    if (milliseconds < 5) {
      throw new RangeError("Delay needs to be at least five");
    }
    this.delay = Math.trunc(milliseconds);
  }
  setMaxNoOfFormRequestsAllowed(most: number) {
    if (Number.isInteger(most)) {
      this.#mostRequests = most;
    }
  }
}

/** Measure forms like Matomo's Form Analytics plugin. */
export const formAnalytics = (matomo: Matomo) => {
  const plugin = new FormAnalytics(matomo);
  matomo.FormAnalytics = plugin;
  matomo.addPlugin("FormAnalytics", {
    log: (context) => plugin.describeViews(context),
    unload: () => plugin.leave(),
  });
  matomo.on("TrackerSetup", (tracker: Tracker) => plugin.setUp(tracker));
  matomo.on("MatomoInitialized", () => plugin.start());
};
