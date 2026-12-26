import { later } from "@ownside/core/client";

import { createId } from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import type { Scalar } from "../types.js";
import type { FormAnalytics } from "./form-analytics.js";
import { FormField } from "./form-field.js";
import type { FieldElement } from "./form-field.js";

const mostFields = 2500;
const sameSubmit = 1000;
const conversionGap = 2000;
const conversionDelay = 800;
const ignoredTypes = new Set(["button", "submit", "hidden", "reset"]);
const nameAttributes = ["data-matomo-name", "data-piwik-name", "name"];

const firstOf = (element: Element, names: readonly string[]) => {
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value) {
      return value;
    }
  }
  return null;
};
export const isIgnored = (element: Element) =>
  element.matches("[data-matomo-ignore],[data-piwik-ignore]");

/** Measure how a visitor fills in one form. */
export class FormTracker {
  readonly #forms: FormAnalytics;
  readonly fields: FormField[] = [];
  readonly formId: string | null;
  readonly formName: string | null;
  readonly node: Element;
  readonly #known = new Set<Element>();
  readonly #viewedBy = new Set<Tracker>();
  entryFieldName = "";
  exitFieldName = "";
  formViewId = createId();
  lastFocusedFieldName = "";
  #blurredAt: number | undefined;
  #cancel: (() => void) | undefined;
  #changed = new Set<FormField>();
  #detectedAt = Date.now();
  #engagedAt: number | undefined;
  #hasHesitated = false;
  #hasStarted = false;
  #isViewSent = false;
  #lastEngagedAt = 0;
  #lastRequestAt = 0;
  #lastSubmitAt = 0;
  #offBefore = 0;
  #offSince = 0;

  constructor(forms: FormAnalytics, node: Element) {
    const { signal } = forms;
    this.#forms = forms;
    this.node = node;
    this.formId = node.getAttribute("id");
    // An empty name counts as a name, like in Matomo.
    this.formName = firstOf(node, nameAttributes) ?? node.getAttribute("name");
    window.addEventListener("focus", () => this.#onWindowFocus(), { signal });
    window.addEventListener(
      "blur",
      () => {
        this.#blurredAt = Date.now();
      },
      { signal }
    );
    node.addEventListener("submit", () => this.trackFormSubmit(), { signal });
  }

  /** Time in other windows does not count. */
  #onWindowFocus() {
    if (this.#blurredAt === undefined) {
      return;
    }
    const away = Math.max(Date.now() - this.#blurredAt, 0);
    this.#blurredAt = undefined;
    if (this.#lastRequestAt) {
      this.#lastRequestAt += away;
    }
    if (this.#engagedAt === undefined) {
      this.#offBefore += away;
    } else {
      this.#offSince += away;
    }
  }

  reset() {
    this.#detectedAt = Date.now();
    this.formViewId = createId();
    this.#changed = new Set();
    this.#engagedAt = undefined;
    this.#lastEngagedAt = 0;
    this.#offSince = 0;
    this.#offBefore = 0;
    this.#hasStarted = false;
    for (const field of this.fields) {
      field.resetOnFormSubmit();
    }
  }

  get #engagedTime() {
    return Math.max(
      this.#lastEngagedAt - (this.#engagedAt ?? 0) - this.#offSince,
      0
    );
  }

  trackFormSubmit() {
    const now = Date.now();
    if (this.#lastSubmitAt && now - this.#lastSubmitAt < sameSubmit) {
      return;
    }
    this.#lastSubmitAt = now;
    this.setEngagedWithForm();
    this.sendUpdate(this.fields, [
      ["fa_su", 1],
      ["fa_tts", this.#engagedTime],
    ]);
    this.reset();
  }

  trackFormConversion() {
    const convert = () => this.sendUpdate([], [["fa_co", 1]]);
    if (
      this.#lastRequestAt &&
      Date.now() - this.#lastRequestAt < conversionGap
    ) {
      later(this.#forms.signal, conversionDelay, convert);
    } else {
      convert();
    }
  }

  shouldBeTracked() {
    return this.fields.length > 0;
  }

  hasViewFor(tracker: Tracker) {
    return (
      this.#viewedBy.has(tracker) ||
      (this.#isViewSent && this.#forms.trackers.list.includes(tracker))
    );
  }
  /** The view goes along with a page view. */
  addView(tracker: Tracker) {
    this.#viewedBy.add(tracker);
  }

  trackInitialFormView() {
    if (!this.#isViewSent && this.#viewedBy.size === 0) {
      this.#isViewSent = true;
      this.sendUpdate([], [["fa_fv", 1]]);
    }
  }

  setEngagedWithForm() {
    this.#lastEngagedAt = Date.now();
    this.#engagedAt ??= this.#lastEngagedAt;
  }

  trackFieldUpdate(field: FormField) {
    this.#changed.add(field);
    this.scheduleSendUpdate();
  }

  #stopWaiting() {
    this.#cancel?.();
    this.#cancel = undefined;
  }

  #sendChanged() {
    const changed = [...this.#changed];
    this.#changed = new Set();
    this.sendUpdate(changed);
  }

  scheduleSendUpdate() {
    this.#stopWaiting();
    this.#cancel = later(this.#forms.signal, this.#forms.delay, () =>
      this.#sendChanged()
    );
  }

  /** Send changes that wait when the page closes. */
  leave() {
    if (this.#cancel) {
      this.#stopWaiting();
      this.sendUpdate([...this.#changed]);
    }
  }

  #engagement() {
    if (this.#engagedAt === undefined) {
      return [];
    }
    const pairs: [string, Scalar][] = [];
    if (!this.#hasStarted) {
      this.#hasStarted = true;
      pairs.push(["fa_st", 1]);
    }
    if (!this.#hasHesitated) {
      this.#hasHesitated = true;
      pairs.push([
        "fa_ht",
        this.#engagedAt - this.#detectedAt - this.#offBefore,
      ]);
    }
    const spent = this.#lastRequestAt
      ? Math.max(this.#lastEngagedAt - this.#lastRequestAt, 0)
      : this.#engagedTime;
    this.#lastRequestAt = Date.now();
    return [...pairs, ["fa_ts", spent] as const];
  }

  sendUpdate(
    fields: readonly FormField[] = [],
    extra: readonly (readonly [string, Scalar])[] = []
  ) {
    if (!this.shouldBeTracked()) {
      return;
    }
    this.#stopWaiting();
    const details = fields.map((field) => field.getTrackingParams());
    this.#forms.send([
      ["fa_vid", this.formViewId],
      ["fa_id", this.formId],
      ["fa_name", this.formName],
      ["fa_ef", this.entryFieldName || null],
      ["fa_lf", this.exitFieldName || null],
      ["fa_fields", details.length > 0 ? JSON.stringify(details) : null],
      ...this.#engagement(),
      ...extra,
    ]);
  }

  #addField(element: FieldElement) {
    const type = element.getAttribute("type");
    if (
      this.fields.length > mostFields ||
      this.#known.has(element) ||
      isIgnored(element) ||
      element.localName === "button" ||
      ignoredTypes.has(type ?? "")
    ) {
      return;
    }
    const name = firstOf(element, [...nameAttributes, "id"]);
    if (!name) {
      return;
    }
    this.#known.add(element);
    const field = this.fields.find(({ fieldName }) => fieldName === name);
    if (field) {
      field.addNode(element);
      return;
    }
    const shown = element.localName === "input" ? type || "text" : type;
    this.fields.push(
      new FormField(this, element, shown, name, this.#forms.signal)
    );
  }

  /** Look for fields that the form did not have before. */
  scanForFields() {
    for (const element of this.node.querySelectorAll<FieldElement>(
      "input,select,textarea"
    )) {
      this.#addField(element);
    }
  }
}
