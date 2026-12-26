import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { linkedAddress, withoutQuery } from "./addresses.js";
import {
  acceptsPageIds,
  sessionParameter,
  visitorParameter,
} from "./page-ids.js";

/** Report clicks on links to other websites. */
export const observeOutgoing = (
  signal: AbortSignal,
  report: (link: Fields) => void
) => {
  const { origin } = location;
  document.addEventListener(
    "click",
    ({ target }) => {
      const link = target instanceof Element ? target.closest("a") : null;
      if (!link?.href || !URL.canParse(link.href)) {
        return;
      }
      const url = new URL(link.href);
      if (url.protocol.startsWith("http") && url.origin !== origin) {
        report({
          href: withoutQuery(link.href),
          text: link.textContent || link.title || "",
        });
      }
    },
    { signal }
  );
};

type VisitorPair = [name: string, value: string][];
const names = [visitorParameter, sessionParameter];
const isMarked = ({ searchParams }: URL) =>
  names.some((name) => searchParams.has(name));

const append = (url: URL, ids: VisitorPair) => {
  for (const [name, value] of ids) {
    url.searchParams.append(name, value);
  }
  return url.href;
};

/**
 * Pass the visitor on to the site's other domains. Only the address that the browser
 * opens carries the IDs, and the page gets the original attributes back at once.
 */
export const decorateLinks = (
  signal: AbortSignal,
  domains: readonly string[],
  readIds: () => VisitorPair | undefined
) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const undo: (() => void)[] = [];
  const restore = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const task of undo.splice(0)) {
      task();
    }
  };
  const restoreLater = (task: () => void) => {
    undo.push(task);
    timer ??= setTimeout(restore, 0);
  };
  const replaceAttribute = (element: Element, name: string, value: string) => {
    const read = () => memberOf(element, "getAttribute").call(element, name);
    const write = (text: string) =>
      memberOf(element, "setAttribute").call(element, name, text);
    const previous = read();
    write(value);
    restoreLater(() => {
      if (read() !== value) {
        return;
      }
      if (previous === null) {
        memberOf(element, "removeAttribute").call(element, name);
      } else {
        write(previous);
      }
    });
  };
  const visitorIds = () => (acceptsPageIds() ? readIds() : undefined);

  const onClick = (event: MouseEvent) => {
    restore();
    const isOther = event.type === "auxclick" && event.button !== 1;
    if (event.defaultPrevented || isOther) {
      return;
    }
    const link = event
      .composedPath()
      .find(
        (target) =>
          (target instanceof HTMLAnchorElement ||
            target instanceof HTMLAreaElement) &&
          target.hasAttribute("href")
      );
    if (
      !(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)
    ) {
      return;
    }
    const url = linkedAddress(link.href, domains, location.origin);
    const ids = url && !isMarked(url) ? visitorIds() : undefined;
    if (url && ids) {
      replaceAttribute(link, "href", append(url, ids));
    }
  };

  const readTarget = (
    form: HTMLFormElement,
    submitter: HTMLButtonElement | HTMLInputElement | undefined
  ) => {
    const hasOwnAction = submitter?.hasAttribute("formaction") ?? false;
    const action =
      submitter && hasOwnAction
        ? submitter.formAction
        : String(memberOf(form, "action"));
    const method = (
      submitter?.hasAttribute("formmethod")
        ? submitter.formMethod
        : String(memberOf(form, "method"))
    ).toLowerCase();
    const url =
      method === "dialog"
        ? undefined
        : linkedAddress(action, domains, location.origin);
    return {
      attribute: hasOwnAction ? "formaction" : "action",
      method,
      owner: submitter && hasOwnAction ? submitter : form,
      url: url && !isMarked(url) ? url : undefined,
    };
  };
  const onSubmit = (event: SubmitEvent) => {
    restore();
    const { submitter, target: form } = event;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement)) {
      return;
    }
    const button =
      submitter instanceof HTMLButtonElement ||
      submitter instanceof HTMLInputElement
        ? submitter
        : undefined;
    const target = readTarget(form, button);
    if (!target.url) {
      return;
    }
    if (target.method === "get") {
      // The browser replaces the query of a GET form with its fields.
      const elements = memberOf(form, "elements");
      if (names.some((name) => elements.namedItem(name))) {
        return;
      }
      const cancelled = new AbortController();
      memberOf(form, "addEventListener").call(
        form,
        "formdata",
        (entries: Event) => {
          if (!(entries instanceof FormDataEvent)) {
            return;
          }
          const { formData } = entries;
          const latest = readTarget(form, button);
          const ids =
            latest.method === "get" && latest.url ? visitorIds() : undefined;
          for (const [name, value] of ids ?? []) {
            if (!formData.has(name)) {
              formData.append(name, value);
            }
          }
        },
        { once: true, signal: cancelled.signal }
      );
      restoreLater(() => cancelled.abort());
      return;
    }
    const ids = visitorIds();
    if (ids) {
      replaceAttribute(target.owner, target.attribute, append(target.url, ids));
    }
  };
  document.addEventListener("click", onClick, { signal });
  document.addEventListener("auxclick", onClick, { signal });
  document.addEventListener("submit", onSubmit, { signal });
  signal.addEventListener("abort", restore, { once: true });
};
