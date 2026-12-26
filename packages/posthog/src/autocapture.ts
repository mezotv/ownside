import { isCallable } from "@ownside/core/callable";

import { defaultIgnored, PressedElement } from "./clicks.js";
import { describeElement } from "./element-properties.js";
import {
  hasPointer,
  isElement,
  isExcluded,
  isInteractive,
  isReadable,
  matches,
  matchesAny,
  pathOf,
  tagOf,
  targetOf,
} from "./elements.js";
import type { Feature, Host } from "./host.js";
import type { AutocaptureOptions } from "./options.js";
import { mayReportRage, RageClicks } from "./rageclick.js";
import { selectedText } from "./selection.js";
import { isFlag } from "./values.js";
import type { Properties } from "./values.js";

const optOutKey = "$autocapture_disabled_server_side";
const copyEvent = "$copy_autocapture";
const pointerEvents = [
  "pointercancel",
  "pointerdown",
  "pointermove",
  "pointerup",
] as const;
const copyEvents = ["copy", "cut", "paste"] as const;
const valuelessInputs = new Set([
  "button",
  "checkbox",
  "file",
  "hidden",
  "image",
  "password",
  "reset",
  "submit",
]);

const matchesPage = (patterns: readonly (string | RegExp)[], url: string) =>
  patterns.some((pattern) => url.search(pattern) !== -1);

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isReportableField = (element: Element): element is Field => {
  if (element instanceof HTMLInputElement) {
    return !valuelessInputs.has(element.type);
  }
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLSelectElement && !element.multiple)
  );
};

/** Report clicks, changes and form submissions that match the page's options. */
export class Autocapture implements Feature {
  readonly #host: Host;
  readonly #pressed: PressedElement;
  readonly #rage: RageClicks;
  readonly #selectors = new Map<string, ReadonlySet<string>>();
  #controller: AbortController | undefined;
  #answered = false;
  #optedOut: boolean | undefined;
  #chainOnly = false;

  constructor(host: Host) {
    this.#host = host;
    this.#rage = new RageClicks(host.config.rageclick);
    this.#pressed = new PressedElement(
      () => host.distinctId,
      () => this.#options.css_selector_ignorelist ?? defaultIgnored
    );
  }

  get #options(): AutocaptureOptions {
    const { autocapture } = this.#host.config;
    return autocapture === true || autocapture === false ? {} : autocapture;
  }
  get enabled() {
    const { config, persistence } = this.#host;
    const saved = persistence.get(optOutKey);
    const local = config.advanced_disable_flags && !this.#answered;
    if (!this.#answered && !local) {
      return false;
    }
    if (this.#optedOut === undefined && !isFlag(saved) && !local) {
      return false;
    }
    return Boolean(config.autocapture) && !(this.#optedOut ?? saved);
  }

  start() {
    this.#update();
  }
  onOptions() {
    this.#update();
  }
  onSettings(settings: Properties | undefined) {
    this.#answered = true;
    if (settings) {
      this.#chainOnly ||= Boolean(settings.elementsChainAsString);
      const { autocapture_opt_out: optedOut } = settings;
      if (isFlag(optedOut)) {
        this.#host.persistence.register({ [optOutKey]: optedOut });
        this.#optedOut = optedOut;
      }
    }
    this.#update();
  }
  discard() {
    this.#pressed.forget();
  }
  dispose() {
    this.#pressed.forget();
    this.#selectors.clear();
    this.#controller?.abort();
    this.#controller = undefined;
  }
  /** Name the selectors that events should report, such as those used by an action. */
  setSelectors(owner: string, selectors: ReadonlySet<string>) {
    this.#selectors.set(owner, selectors);
  }

  #update() {
    if (!this.enabled) {
      this.#pressed.forget();
      return;
    }
    if (this.#controller) {
      return;
    }
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const options = { capture: true, signal };
    const observe = (event: Event) => this.#attempt(() => this.#onEvent(event));
    window.addEventListener("blur", () => this.#pressed.forget(), { signal });
    for (const type of ["submit", "change", "click"] as const) {
      document.addEventListener(type, observe, options);
    }
    for (const type of pointerEvents) {
      document.addEventListener(
        type,
        (event) => {
          if (this.enabled) {
            this.#pressed.observe(event);
          } else {
            this.#pressed.forget();
          }
        },
        options
      );
    }
    if (this.#options.capture_copied_text) {
      for (const type of copyEvents) {
        document.addEventListener(
          type,
          (event) => this.#attempt(() => this.#capture(event, copyEvent)),
          options
        );
      }
    }
  }
  #attempt(task: () => void) {
    try {
      task();
    } catch (error) {
      this.#host.log.error("An event could not be captured", String(error));
    }
  }
  #onEvent(event: Event) {
    const pressed =
      event.type === "click" && event instanceof MouseEvent
        ? this.#pressed.resolve(event)
        : undefined;
    if (pressed === null) {
      return;
    }
    this.#capture(event, "$autocapture", pressed);
  }

  #allows(element: Element, event: Event, copying: boolean) {
    if (tagOf(element) === "html") {
      return false;
    }
    const options = this.#options;
    const { get_current_url: change } = this.#host.config;
    const url = change?.(location.href) || location.href;
    const { complete, path } = pathOf(element);
    const {
      css_selector_allowlist: selectors,
      css_selector_ignorelist: ignored = defaultIgnored,
      dom_event_allowlist: events,
      element_allowlist: elements,
      url_allowlist: allowedUrls,
      url_ignorelist: ignoredUrls,
    } = options;
    const permitted = [
      complete,
      !allowedUrls || matchesPage(allowedUrls, url),
      !ignoredUrls || !matchesPage(ignoredUrls, url),
      copying || !events || events.some((type) => type === event.type),
      !elements || path.some((item) => elements.includes(tagOf(item))),
      !selectors || matchesAny(path, selectors),
      !matchesAny(path, ignored),
    ];
    return (
      !permitted.includes(false) && Autocapture.#matters(path, event, copying)
    );
  }
  static #matters(path: readonly Element[], event: Event, copying: boolean) {
    const [element, ...around] = path;
    if (!element) {
      return false;
    }
    if (event.type === "click" && hasPointer(element)) {
      return true;
    }
    if (copying) {
      return true;
    }
    const tag = tagOf(element);
    if (tag === "form") {
      return event.type === "submit";
    }
    if (["input", "select", "textarea"].includes(tag)) {
      return event.type === "change" || event.type === "click";
    }
    return (
      event.type === "click" &&
      (around.some((item) => isInteractive(item) || hasPointer(item)) ||
        isInteractive(element) ||
        element.getAttribute("contenteditable") === "true")
    );
  }

  #capture(event: Event, name: string, pressed?: Element) {
    if (!this.enabled) {
      this.#pressed.forget();
      return;
    }
    const { config } = this.#host;
    const found = pressed ?? targetOf(event);
    const target = found instanceof Text ? found.parentNode : found;
    if (
      name === "$autocapture" &&
      event.type === "click" &&
      event instanceof MouseEvent &&
      config.rageclick &&
      this.#rage.add(
        {
          time: event.timeStamp || Date.now(),
          x: event.clientX,
          y: event.clientY,
        },
        target
      ) &&
      mayReportRage(target, config.rageclick)
    ) {
      this.#capture(event, "$rageclick", pressed);
    }
    const copying = name === copyEvent;
    if (!isElement(target) || !this.#allows(target, event, copying)) {
      return;
    }
    const described = describeElement(target, event, {
      chainOnly: this.#chainOnly,
      dropHashes: config.disable_capture_url_hashes,
      ignoredAttributes: this.#options.element_attribute_ignorelist,
      maskAttributes: config.mask_all_element_attributes,
      maskText: config.mask_all_text,
    });
    if (!described) {
      return;
    }
    const { properties } = described;
    const selectors = this.#selectorsFor(target, described.target);
    if (selectors.length > 0) {
      properties.$element_selectors = selectors;
    }
    if (copying && !Autocapture.#addCopied(target, event, properties)) {
      return;
    }
    if (name === "$autocapture" && event.type === "change") {
      this.#addValue(target, properties);
    }
    this.#host.capture(name, properties);
  }
  #selectorsFor(...elements: Element[]) {
    const selectors = new Set(
      [...this.#selectors.values()].flatMap((items) => [...items])
    );
    return [...selectors].filter((selector) =>
      elements.some((element) => matches(element, selector))
    );
  }
  static #addCopied(target: Element, event: Event, properties: Properties) {
    properties.$copy_type = event.type || "clipboard";
    if (event.type === "paste") {
      return true;
    }
    const selected = isExcluded(target) ? undefined : selectedText();
    if (!selected) {
      return false;
    }
    properties.$selected_content = selected.text;
    properties.$clipboard_text_length = selected.length;
    return true;
  }
  /** Read a field's value only when the page named the field. */
  #addValue(target: Element, properties: Properties) {
    const {
      capture_value_css_selector_allowlist: allowed,
      css_selector_ignorelist: ignored = defaultIgnored,
    } = this.#options;
    if (this.#host.config.mask_all_text || !isReportableField(target)) {
      return;
    }
    const selectors = allowed ?? ["[data-ph-capture-value]"];
    const source =
      target instanceof HTMLSelectElement
        ? (target.options[target.selectedIndex] ?? target)
        : target;
    if (
      isReadable(target) &&
      !isExcluded(source) &&
      !matchesAny(pathOf(source).path, ignored) &&
      !target.querySelector(".ph-no-capture, .ph-sensitive") &&
      (isCallable(selectors)
        ? selectors(target)
        : selectors.some((selector) => matches(target, selector)))
    ) {
      properties.$input_value = target.value;
    }
  }
}
