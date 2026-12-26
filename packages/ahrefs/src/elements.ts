import { whenParsed } from "@ownside/core/page";

import type { AhrefsOptions, EventOptions } from "./types.js";

type Send = (name: string, options: EventOptions) => void;

const propertyClass = /\bAhrefsAnalytics-prop-(?<name>[^\s-]+)-(?<value>\S+)/gu;
const eventClass = /\bAhrefsAnalytics-event-(?<name>\S+)/gu;
const eventSelector = '[class^="AhrefsAnalytics-event-"]';
const inertProtocol = /^(?:blob|data|javascript):$/u;

const classNames = (element: Element) =>
  element instanceof HTMLElement ? element.className : "";

const classProperties = (element: Element) => {
  const pairs = Array.from(
    classNames(element).matchAll(propertyClass),
    ({ groups }) => [groups?.name ?? "", groups?.value ?? ""] as const
  );
  return pairs.length ? Object.fromEntries(pairs) : undefined;
};

const classEvents = (element: Element) =>
  Array.from(
    classNames(element).matchAll(eventClass),
    ({ groups }) => groups?.name ?? ""
  );

const formAction = (form: HTMLFormElement) => {
  const action = form.getAttribute("action") || location.href;
  return URL.canParse(action, document.baseURI)
    ? new URL(action, document.baseURI).href
    : action;
};

/**
 * Bind to each link and form. A delegated listener would miss links whose clicks
 * are cancelled by a client-side router further up the page.
 */
export const observeElements = (
  signal: AbortSignal,
  { formSubmissions = true, linkClicks = true }: AhrefsOptions,
  send: Send
) => {
  const bound = {
    custom: new WeakSet<Element>(),
    form: new WeakSet<Element>(),
    link: new WeakSet<Element>(),
  };
  const sendClassEvents = (element: Element) => {
    const props = classProperties(element);
    for (const name of classEvents(element)) {
      send(name, props ? { props } : {});
    }
  };
  const bindLink = (link: HTMLAnchorElement) => {
    if (!linkClicks || bound.link.has(link)) {
      return;
    }
    bound.link.add(link);
    const report = (event: MouseEvent) => {
      const middle = event.type !== "auxclick" || event.button === 1;
      if (
        event.defaultPrevented ||
        !middle ||
        !link.href ||
        inertProtocol.test(link.protocol)
      ) {
        return;
      }
      send("x-link-click", {
        meta: {
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        },
        props: { ...classProperties(link), href: link.href },
      });
    };
    link.addEventListener("click", report, { signal });
    link.addEventListener("auxclick", report, { signal });
  };
  const bindForm = (form: HTMLFormElement) => {
    if (bound.form.has(form)) {
      return;
    }
    bound.form.add(form);
    const report = (event: SubmitEvent) => {
      if (formSubmissions && !event.defaultPrevented) {
        const props = { ...classProperties(form), action: formAction(form) };
        send("x-form-submit", { props });
      }
      sendClassEvents(form);
    };
    form.addEventListener("submit", report, { signal });
  };
  const bindCustom = (element: Element) => {
    if (element instanceof HTMLFormElement || bound.custom.has(element)) {
      return;
    }
    bound.custom.add(element);
    element.addEventListener("click", () => sendClassEvents(element), {
      signal,
    });
  };
  const scan = (scope: ParentNode) => {
    for (const link of scope.querySelectorAll("a")) {
      bindLink(link);
    }
    for (const form of scope.querySelectorAll("form")) {
      bindForm(form);
    }
    for (const element of scope.querySelectorAll(eventSelector)) {
      bindCustom(element);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) {
          continue;
        }
        if (node instanceof HTMLAnchorElement && node.href) {
          bindLink(node);
        }
        if (node instanceof HTMLFormElement) {
          bindForm(node);
        }
        if (classEvents(node).length) {
          bindCustom(node);
        }
        scan(node);
      }
    }
  });
  whenParsed(signal, () => {
    scan(document);
    observer.observe(document.body, { childList: true, subtree: true });
  });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
