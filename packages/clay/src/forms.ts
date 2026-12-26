import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { isVisible } from "./clicks.js";
import { seconds } from "./focus.js";
import {
  fieldRecords,
  isField,
  isSecret,
  keyOf,
  readField,
  traitsOf,
} from "./form-fields.js";
import type { FieldRecord } from "./form-fields.js";

/** Forms that other vendors use to send their own requests. */
const pixels = [
  "facebook.com/tr",
  "connect.facebook.net",
  "px.ads.linkedin.com",
  "bat.bing.com",
  "googleads.g.doubleclick.net",
  "analytics.google.com/g/collect",
  "ct.pinterest.com",
  "analytics.twitter.com",
  "ads.twitter.com",
  "tr.snapchat.com",
  "tiktok.com/i18n",
  "ad.atdmt.com",
];
const isPixel = (form: HTMLElement) => {
  const action = (form.getAttribute("action") ?? "").toLowerCase();
  return pixels.some((host) => action.includes(host)) || !isVisible(form);
};

const isForm = (container: Element): container is HTMLFormElement =>
  container.tagName === "FORM";
/** Many pages collect input without a form element. Find the element that plays its part. */
const containerOf = (field: Element, scope: Document | Element) => {
  const page = field.ownerDocument;
  const found =
    field.closest("form") ??
    field.closest("section") ??
    field.closest("article") ??
    field.parentElement?.closest(
      'body div[class*="form"], body div[id*="form"]'
    ) ??
    field.closest("[data-form]") ??
    field.closest('[role="form"]') ??
    field.closest(".form-container") ??
    field.closest(".form-wrapper") ??
    page.body;
  // A container around the chosen scope would expose fields outside it.
  const isOutside =
    page === document && scope instanceof Element && !scope.contains(found);
  return isOutside ? scope : found;
};

// oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
const mix = (hash: number, code: number) => (33 * hash) ^ code;
const hashOf = (text: string) => {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- The hash covers UTF-16 units.
    hash = mix(hash, text.charCodeAt(index));
  }
  return (hash < 0 ? hash + 2 ** 32 : hash).toString(36);
};
const formNames = () => {
  const frames = new WeakMap<Document, number>();
  let count = 0;
  const positionOf = (container: Element) => {
    const steps: string[] = [];
    let element: Element | null = container;
    while (element && element.tagName !== "HTML") {
      const siblings = element.parentElement?.children ?? [];
      const index = Math.max(0, [...siblings].indexOf(element));
      steps.push(`${element.tagName}:${index}`);
      element = element.parentElement;
    }
    const page = container.ownerDocument;
    if (page !== document) {
      if (!frames.has(page)) {
        count += 1;
        frames.set(page, count);
      }
      steps.push(`doc:${frames.get(page)}`);
    }
    return hashOf(steps.join(">"));
  };
  return (container: Element) => {
    const read = (name: string) => container.getAttribute(name) ?? "";
    const [style] = read("class").split(" ");
    if (isForm(container)) {
      return (
        read("id") ||
        read("name") ||
        read("data-form-id") ||
        `form_${style || positionOf(container)}`
      );
    }
    if (read("data-form-id")) {
      return read("data-form-id");
    }
    const name = read("id") || style;
    if (!name && container === document.body) {
      return "container_body";
    }
    return `container_${name || "standalone"}_${positionOf(container)}`;
  };
};
const titleOf = (container: Element) =>
  ["name", "data-form-name", "aria-label"]
    .map((name) => container.getAttribute(name))
    .find(Boolean) ||
  container.querySelector("h1, h2, h3, legend")?.textContent?.trim() ||
  undefined;

interface Interaction {
  action: string;
  fields: Map<string, FieldRecord>;
  isSubmitted: boolean;
  last: number;
  method: string;
  name: string | undefined;
  page: Document;
  started: number;
}
const frameOf = (page: Document) => page !== document && { fromIframe: true };
const begin = (container: Element): Interaction => {
  const read = (name: string) =>
    isForm(container) ? (container.getAttribute(name) ?? "") : "";
  return {
    action: read("action"),
    fields: new Map(),
    isSubmitted: false,
    last: Date.now(),
    method: isForm(container) ? read("method").toLowerCase() || "get" : "",
    name: titleOf(container),
    page: container.ownerDocument,
    started: Date.now(),
  };
};

interface FormOptions {
  abandoned: (form: Fields) => void;
  scope: Document | Element;
  started: (form: Fields) => void;
  submitted: (form: Fields) => void;
  value: (text: string) => void;
}

/** Follow the forms inside a scope: the first use, submission and abandonment. */
export const trackForms = (
  signal: AbortSignal,
  { abandoned, scope, started, submitted, value }: FormOptions
) => {
  const nameOf = formNames();
  const interactions = new Map<string, Interaction>();
  const finished = new Set<string>();
  const scripted = new Set<string>();
  const isInside = (element: Element) =>
    element.ownerDocument !== document || scope.contains(element);

  const readAll = ({ fields }: Interaction, container: Element) => {
    for (const element of container.querySelectorAll(
      "input, select, textarea"
    )) {
      if (!isField(element)) {
        continue;
      }
      const key = keyOf(element);
      const field = readField(element);
      if (field) {
        value(field.value);
        fields.set(key ?? `field_${fields.size}`, field);
      } else if (key && isSecret(element)) {
        // The page can turn a text field into a password field after it was read.
        fields.delete(key);
      }
    }
  };

  const focused = ({ target }: Event) => {
    if (!isField(target) || !isInside(target)) {
      return;
    }
    const container = containerOf(target, scope);
    const formId = nameOf(container);
    let interaction = interactions.get(formId);
    if (!interaction) {
      interaction = begin(container);
      interactions.set(formId, interaction);
      started({ formId, ...frameOf(target.ownerDocument) });
    }
    readAll(interaction, container);
    interaction.last = Date.now();
  };
  const changed = ({ target }: Event) => {
    if (isField(target) && isInside(target)) {
      const container = containerOf(target, scope);
      const interaction = interactions.get(nameOf(container));
      if (interaction) {
        readAll(interaction, container);
      }
    }
  };
  const submit = (form: HTMLFormElement, isScripted: boolean) => {
    if (signal.aborted || !isInside(form) || isPixel(form)) {
      return;
    }
    const formId = nameOf(form);
    // A script may call submit() after the browser's own event for the same form.
    if (isScripted ? finished.has(formId) : scripted.has(formId)) {
      return;
    }
    if (isScripted) {
      scripted.add(formId);
      later(signal, 0, () => scripted.delete(formId));
    }
    const interaction = interactions.get(formId) ?? begin(form);
    interactions.set(formId, interaction);
    interaction.isSubmitted = true;
    readAll(interaction, form);
    finished.add(formId);
    submitted({
      action: interaction.action,
      fields: fieldRecords(interaction.fields),
      formId,
      formName: interaction.name,
      method: interaction.method,
      timeSpent: seconds(Date.now() - interaction.started),
      traits: traitsOf(interaction.fields),
      ...frameOf(form.ownerDocument),
    });
  };
  const leave = (page?: Document) => {
    for (const [formId, form] of interactions) {
      if (page && form.page !== page) {
        continue;
      }
      interactions.delete(formId);
      if (!form.isSubmitted && !finished.has(formId)) {
        abandoned({
          fieldCount: form.fields.size,
          fields: fieldRecords(form.fields),
          formId,
          formName: form.name,
          timeSinceLastInteraction: seconds(Date.now() - form.last),
          timeSpent: seconds(Date.now() - form.started),
          ...frameOf(form.page),
        });
      }
    }
  };
  const listen = (page: Document) => {
    const options = { capture: true, signal };
    page.addEventListener("focusin", focused, options);
    page.addEventListener("change", changed, options);
    page.addEventListener(
      "submit",
      (event) => {
        const { target } = event;
        if (
          event.isTrusted &&
          target &&
          "tagName" in target &&
          target.tagName === "FORM"
        ) {
          // SAFETY: only form elements have this tag name, also in frames.
          submit(target as HTMLFormElement, false);
        }
      },
      options
    );
  };

  listen(document);
  window.addEventListener("beforeunload", () => leave(), { signal });
  const { submit: original } = HTMLFormElement.prototype;
  const wrapped = function wrapped(this: HTMLFormElement) {
    submit(this, true);
    original.call(this);
  };
  HTMLFormElement.prototype.submit = wrapped;
  signal.addEventListener(
    "abort",
    () => {
      if (HTMLFormElement.prototype.submit === wrapped) {
        HTMLFormElement.prototype.submit = original;
      }
    },
    { once: true }
  );

  const pages = new WeakSet<Document>();
  const enterFrame = (frame: HTMLIFrameElement) => {
    // Frames from other origins have no document here.
    const page = frame.contentDocument;
    if (page && !pages.has(page)) {
      pages.add(page);
      listen(page);
      frame.contentWindow?.addEventListener("beforeunload", () => leave(page), {
        signal,
      });
    }
  };
  const frames = new WeakSet<HTMLIFrameElement>();
  const watchFrames = () => {
    for (const frame of scope.querySelectorAll("iframe")) {
      if (!frames.has(frame)) {
        frames.add(frame);
        enterFrame(frame);
        frame.addEventListener("load", () => enterFrame(frame), { signal });
      }
    }
  };
  const watchContent = () => {
    watchFrames();
    for (const field of scope.querySelectorAll("input")) {
      isSecret(field);
    }
  };
  watchContent();
  const observer = new MutationObserver(watchContent);
  observer.observe(scope, { childList: true, subtree: true });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
