import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

export const objectivesTag = "klaviyo-concierge-objectives";
const pause = 250;
const flags = [
  "data-klaviyo-injected",
  "keep-mounted",
  "show-heading",
  "in-search-panel",
];

const isSelector = (text: string | undefined): text is string => {
  if (!text) {
    return false;
  }
  try {
    document.createDocumentFragment().querySelector(text);
    return true;
  } catch {
    return false;
  }
};

/** Put suggestions into the search panel of the theme, and follow what is typed there. */
export const startSearchPanel = (signal: AbortSignal, settings: Fields) => {
  const inputs = textOf(settings.searchInputSelector);
  const places = textOf(settings.searchWidgetInjectionSelector);
  if (signal.aborted || !isSelector(inputs) || !isSelector(places)) {
    return;
  }
  const added = new Set<HTMLElement>();
  let text: string | undefined;
  let cancel: (() => void) | undefined;
  let frame: number | undefined;

  const create = () => {
    const free = [...added].find((node) => !node.isConnected);
    if (free) {
      return free;
    }
    const node = document.createElement(objectivesTag);
    for (const flag of flags) {
      node.setAttribute(flag, "");
    }
    if (text !== undefined) {
      node.setAttribute("search-query", text);
    }
    added.add(node);
    return node;
  };
  const place = () => {
    frame = undefined;
    for (const container of document.querySelectorAll(places)) {
      if (!container.querySelector(objectivesTag)) {
        container.prepend(create());
      }
    }
  };
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(place);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  place();
  document.addEventListener(
    "input",
    ({ target }) => {
      if (target instanceof HTMLInputElement && target.matches(inputs)) {
        const { value } = target;
        cancel?.();
        cancel = later(signal, pause, () => {
          text = value;
          for (const node of added) {
            node.setAttribute("search-query", value);
          }
        });
      }
    },
    { capture: true, signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      for (const node of added) {
        node.remove();
      }
    },
    { once: true }
  );
};
