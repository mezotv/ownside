import type { FormTracker } from "./form-tracker.js";

export type FieldElement =
  | HTMLButtonElement
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement;
type Category = "checkable" | "selectable" | "text";

/** Editors and lists that replace a field send their own events. */
interface Replacement {
  off: (event: string, listener: (event: KeyboardEvent) => void) => void;
  on: (event: string, listener: (event: KeyboardEvent) => void) => void;
}
interface ReplacementGlobals extends Window {
  jQuery?: (element: Element) => Replacement;
  tinymce?: { get?: (id: string) => Replacement | null };
}
const host = (): ReplacementGlobals => window;

const selectable = new Set([
  "color",
  "date",
  "datetime",
  "datetime-local",
  "month",
  "number",
  "range",
  "time",
  "week",
]);
const silentKeys = new Set([9, 16, 17, 18, 20, 27, 91]);
const cursorKeys = new Set([37, 38, 39, 40]);
const deleteKeys = new Set([8, 46]);
const openEvents = new Map([
  ["blur", "select2:close"],
  ["focus", "select2:open"],
]);

const categoryOf = (tag: string, type: string | null): Category => {
  if (tag === "select") {
    return "selectable";
  }
  if (tag === "textarea") {
    return "text";
  }
  if (type === "radio" || type === "checkbox") {
    return "checkable";
  }
  return selectable.has(type ?? "") ? "selectable" : "text";
};

const replacementOf = (element: FieldElement) => {
  if (element.localName === "textarea" && element.id) {
    return host().tinymce?.get?.(element.id) ?? undefined;
  }
  return element.classList.contains("select2-hidden-accessible") &&
    element.localName === "select" &&
    element.nextSibling
    ? host().jQuery?.(element)
    : undefined;
};

/** Measure how a visitor fills in one field. Its value never leaves the page. */
export class FormField {
  readonly #signal: AbortSignal;
  readonly category: Category;
  readonly fieldName: string;
  readonly fieldType: string | null;
  readonly nodes: FieldElement[] = [];
  readonly tagName: string;
  readonly tracker: FormTracker;
  hesitationtime = 0;
  numChanges = 0;
  numCursor = 0;
  numDeletes = 0;
  numFocus = 0;
  timespent = 0;
  #canCountChange = true;
  #hasAutofocus: boolean;
  #hasChanged = false;
  #focusedAt: number | undefined;
  #changedAt: number | undefined;

  constructor(
    tracker: FormTracker,
    element: FieldElement,
    type: string | null,
    name: string,
    signal: AbortSignal
  ) {
    this.tracker = tracker;
    this.tagName = element.localName;
    this.fieldType = type;
    this.fieldName = name;
    this.category = categoryOf(this.tagName, type);
    this.#hasAutofocus = element.hasAttribute("autofocus");
    this.#signal = signal;
    this.addNode(element);
    if (element === document.activeElement) {
      this.onFocus();
    }
  }

  #listen(
    element: FieldElement,
    event: string,
    listener: (event: KeyboardEvent) => void
  ) {
    const replacement = replacementOf(element);
    if (!replacement) {
      // SAFETY: Only the keyup listener reads its event, which has a key.
      element.addEventListener(event, listener as EventListener, {
        signal: this.#signal,
      });
      return;
    }
    const name =
      this.tagName === "select" ? (openEvents.get(event) ?? event) : event;
    replacement.on(name, listener);
    this.#signal.addEventListener("abort", () =>
      replacement.off(name, listener)
    );
  }

  /** Radio buttons with the same name are one field. */
  addNode(element: FieldElement) {
    this.nodes.push(element);
    this.#listen(element, "focus", () => this.onFocus());
    this.#listen(element, "blur", () => this.onBlur());
    if (this.category === "text") {
      this.#listen(element, "keyup", (event) => this.#onKey(event));
      this.#listen(element, "paste", () => this.onChange());
    } else {
      this.#listen(element, "change", () => this.onChange());
    }
  }

  // Matomo reads the numbers of keys, and editors that replace a field send them.
  #onKey({ keyCode, which }: KeyboardEvent) {
    const key = which || keyCode;
    if (silentKeys.has(key)) {
      return;
    }
    const isCursor = cursorKeys.has(key);
    if (!isCursor && !deleteKeys.has(key)) {
      this.onChange();
      return;
    }
    if (!this.isBlank()) {
      if (isCursor) {
        this.numCursor += 1;
      } else {
        this.numDeletes += 1;
      }
      this.tracker.trackFieldUpdate(this);
    }
  }

  resetOnFormSubmit() {
    this.hesitationtime = 0;
    this.timespent = 0;
    this.numFocus = 0;
    this.numDeletes = 0;
    this.numCursor = 0;
    this.numChanges = 0;
    this.#focusedAt = undefined;
    this.#changedAt = undefined;
    this.#canCountChange = true;
    this.#hasChanged = false;
    this.#hasAutofocus = false;
  }

  /** The browser set the focus, and the visitor did not use another field. */
  isAutoFocus() {
    const { entryFieldName, exitFieldName } = this.tracker;
    const isOther = (name: string) => name !== "" && name !== this.fieldName;
    if (isOther(entryFieldName) || isOther(exitFieldName)) {
      this.#hasAutofocus = false;
    }
    return this.#hasAutofocus;
  }

  isBlank() {
    return this.category === "checkable"
      ? !this.nodes.some((node) => "checked" in node && node.checked)
      : !this.nodes[0]?.value;
  }

  getFieldSize() {
    return this.category === "text" ? (this.nodes[0]?.value.length ?? 0) : -1;
  }

  getTimeSpent() {
    if (this.#focusedAt === undefined || this.isAutoFocus()) {
      return this.timespent;
    }
    const until = this.#changedAt ?? Date.now();
    return this.timespent + Math.max(until - this.#focusedAt, 0);
  }

  /** The time that the visitor waited before the first change. */
  getHesitationTime() {
    return this.numChanges ||
      this.#focusedAt === undefined ||
      this.isAutoFocus()
      ? this.hesitationtime
      : this.hesitationtime + Date.now() - this.#focusedAt;
  }

  getTrackingParams() {
    return Object.fromEntries([
      ["fa_fts", this.getTimeSpent()],
      ["fa_fht", this.getHesitationTime()],
      ["fa_fb", this.isBlank()],
      ["fa_fn", this.fieldName],
      ["fa_fch", this.numChanges],
      ["fa_ff", this.numFocus],
      ["fa_fd", this.numDeletes],
      ["fa_fcu", this.numCursor],
      ["fa_ft", this.fieldType || this.tagName],
      ["fa_fs", this.getFieldSize()],
    ]);
  }

  onFocus() {
    this.#focusedAt = Date.now();
    this.#changedAt = undefined;
    this.#hasChanged = false;
    const last = this.tracker.lastFocusedFieldName;
    if (last === this.fieldName) {
      return;
    }
    if (last) {
      this.#hasAutofocus = false;
    }
    this.tracker.lastFocusedFieldName = this.fieldName;
    this.#canCountChange = true;
    if (!this.isAutoFocus()) {
      this.numFocus += 1;
      this.tracker.setEngagedWithForm();
      this.tracker.trackFieldUpdate(this);
      this.tracker.exitFieldName = this.fieldName;
    }
  }

  onBlur() {
    const start = this.#focusedAt;
    if (start === undefined) {
      return;
    }
    if (this.#hasChanged) {
      this.timespent += (this.#changedAt ?? start) - start;
      this.#changedAt = undefined;
    } else if (!this.isAutoFocus()) {
      const passed = Date.now() - start;
      this.timespent += passed;
      this.hesitationtime += this.numChanges ? 0 : passed;
      this.tracker.setEngagedWithForm();
      this.tracker.trackFieldUpdate(this);
    }
    this.#focusedAt = undefined;
  }

  onChange() {
    const now = Date.now();
    this.#changedAt = now;
    if (this.isAutoFocus()) {
      this.#focusedAt = now;
    }
    if (this.#focusedAt === undefined) {
      return;
    }
    this.#hasAutofocus = false;
    this.#hasChanged = true;
    if (!this.numChanges) {
      this.hesitationtime += now - this.#focusedAt;
    }
    if (this.#canCountChange) {
      this.numChanges += 1;
      this.#canCountChange = false;
    }
    this.tracker.entryFieldName ||= this.fieldName;
    this.tracker.setEngagedWithForm();
    this.tracker.trackFieldUpdate(this);
  }
}
