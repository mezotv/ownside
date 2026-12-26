import { later } from "@ownside/core/client";
import { deepActiveElement } from "@ownside/widget/focus";

import type { Config } from "./config.js";
import { styleOf } from "./guide-styles.js";
import { isVisible } from "./visibility.js";

const retryDelay = 50;
const mostRetries = 100;
const titles = ["._pendo-text-title", "h1,h2,h3,h4,h5,h6", ".bb-text"];
const trappable = [
  "a[href]:not([disabled])",
  "button:not([disabled])",
  "textarea:not([disabled])",
  'input[type="text"]:not([disabled])',
  'input[type="radio"]:not([disabled])',
  'input[type="checkbox"]:not([disabled])',
  "select:not([disabled])",
  "[tabindex]",
  "iframe",
].join(",");
const usable = ':not([disabled]):not([tabindex="-1"])';
const focusable = `:is(a[href],button,textarea,input,select,[tabindex])${usable},iframe`;
const bare =
  ".pendo-start-focus-bumper,.pendo-end-focus-bumper{margin:0;padding:0;outline:none;border:none;box-shadow:none}";
/** Name a dialog after its first title, or after the guide. */
export const labelDialog = (container: HTMLElement, name: string) => {
  if (
    container.getAttribute("role") !== "dialog" ||
    container.getAttribute("aria-labelledby")?.trim() ||
    container.getAttribute("aria-label")?.trim()
  ) {
    return;
  }
  for (const selector of titles) {
    const title = [...container.querySelectorAll(selector)].find(
      (element) => element.id && element.textContent?.trim()
    );
    if (title) {
      container.setAttribute("aria-labelledby", title.id);
      return;
    }
  }
  if (name.trim()) {
    container.setAttribute("aria-label", name);
  }
};
/** Focus a step as soon as it shows. Its pictures can delay that. */
export const focusWhenReady = (signal: AbortSignal, element: HTMLElement) => {
  let tries = 0;
  const attempt = () => {
    if (isVisible(element)) {
      element.focus();
    }
    const root = element.getRootNode();
    const focused =
      root instanceof ShadowRoot ? root.activeElement : document.activeElement;
    tries += 1;
    if (focused !== element && tries < mostRetries) {
      later(signal, retryDelay, attempt);
    }
  };
  attempt();
};
const createBumper = (side: "end" | "start") => {
  const bumper = document.createElement("div");
  bumper.id = `pendo-${side}-focus-bumper-${Date.now()}`;
  bumper.className = `pendo-${side}-focus-bumper`;
  bumper.tabIndex = 0;
  return bumper;
};
/** Empty elements around a step tell when the focus is about to leave it. */
const addBumpers = (container: HTMLElement, config: Config) => {
  const start = createBumper("start");
  const end = createBumper("end");
  const style = styleOf(bare, config);
  style.id = `pendo-focus-bumper-styles${Date.now()}`;
  container.prepend(start, style);
  container.append(end);
  return { end, start };
};
const activeBeside = (element: Element) => {
  const root = element.getRootNode();
  return root instanceof ShadowRoot
    ? root.activeElement
    : document.activeElement;
};
const isTab = (event: KeyboardEvent) => event.key === "Tab";
/** Whether an element is inside another, also through shadow roots. */
const holds = (outer: Element, inner: Element | null): boolean => {
  if (!inner) {
    return false;
  }
  const root = inner.getRootNode();
  return (
    outer.contains(inner) ||
    (root instanceof ShadowRoot && holds(outer, root.host))
  );
};
const isStop = (element: Element): element is HTMLElement =>
  element instanceof HTMLElement &&
  isVisible(element) &&
  (element.localName === "iframe" ||
    element.isContentEditable ||
    (element.tabIndex >= 0 && !element.matches(":disabled")));
/** What Tab reaches in a highlighted element, itself included. */
const stopsIn = (element: Element): HTMLElement[] => [
  ...(isStop(element) ? [element] : []),
  ...[...(element.shadowRoot?.children ?? []), ...element.children].flatMap(
    (child) => stopsIn(child)
  ),
];
/** One radio button stands for its group: the chosen one, or else the first. */
const entryOf = (element: HTMLElement, all: HTMLElement[]) => {
  const poll = element.dataset.pendoPollId;
  const isRadio = element.getAttribute("type") === "radio" && poll;
  return (
    (isRadio &&
      all.find(
        (item) =>
          item instanceof HTMLInputElement &&
          item.checked &&
          item.dataset.pendoPollId === poll
      )) ||
    element
  );
};
/** Keep Tab inside a step, together with the element it highlights. */
export const keepFocus = (
  signal: AbortSignal,
  container: HTMLElement,
  highlighted: () => Element[],
  config: Config
) => {
  const inside = [...container.querySelectorAll<HTMLElement>(trappable)];
  const [first] = inside;
  const last = inside.at(-1);
  if (!first || !last) {
    return false;
  }
  const { end, start } = addBumpers(container, config);
  const isOutside = (element: Element | null) =>
    element !== null &&
    element !== document.body &&
    element !== document.documentElement &&
    !holds(container, element) &&
    !highlighted().some((part) => holds(part, element));
  const nextOf = (isBackward: boolean, isDown: boolean) => {
    const [target] = highlighted();
    const beside = target ? stopsIn(target) : [];
    const active = activeBeside(container);
    const deepest = deepActiveElement();
    const place = deepest instanceof HTMLElement ? beside.indexOf(deepest) : -1;
    const isNowhere =
      active === container || document.activeElement === document.body;
    const edge = isBackward ? last : first;
    let next: HTMLElement | undefined;
    if (isBackward) {
      const isLeaving = active === start || isNowhere;
      if (isDown && place === 0) {
        next = last;
      } else if (isLeaving) {
        next = beside.at(-1) ?? last;
      }
    } else if (isDown && place !== -1 && place === beside.length - 1) {
      next = first;
    } else if (active === end) {
      next = beside[0] ?? first;
    } else if (isNowhere) {
      next = first;
    }
    return next ?? (beside.length > 0 && isOutside(deepest) ? edge : undefined);
  };
  const guard = (event: KeyboardEvent) => {
    const next = isTab(event)
      ? nextOf(event.shiftKey, event.type === "keydown")
      : undefined;
    if (next) {
      const entry = entryOf(next, inside);
      entry.focus();
      if (activeBeside(entry) !== entry) {
        (event.shiftKey ? last : first).focus();
      }
      event.preventDefault();
    }
  };
  document.addEventListener("keydown", guard, { signal });
  document.addEventListener("keyup", guard, { signal });
  document.addEventListener(
    "focusin",
    ({ relatedTarget, target }) => {
      const [part] = highlighted();
      const isFromFrame =
        relatedTarget instanceof HTMLIFrameElement &&
        part !== undefined &&
        holds(part, relatedTarget);
      if (isFromFrame && target instanceof Element && isOutside(target)) {
        const isAfter =
          // oxlint-disable-next-line no-bitwise -- The DOM answers with a bit mask.
          relatedTarget.compareDocumentPosition(target) &
          Node.DOCUMENT_POSITION_FOLLOWING;
        (isAfter ? first : last).focus();
      }
    },
    { signal }
  );
  return true;
};
const all = () => [...document.querySelectorAll<HTMLElement>(focusable)];
const go = (element: HTMLElement | undefined, event: Event) => {
  if (element) {
    element.focus();
    event.preventDefault();
  }
};
const insideGuides = () => [
  ...document.querySelectorAll<HTMLElement>(
    `[id^="pendo-g-"] :is(${focusable})`
  ),
];
/** Let Tab go from the element that opens the resource center into it, and back. */
export const linkFocus = (
  signal: AbortSignal,
  container: HTMLElement,
  opener: HTMLElement,
  config: Config
) => {
  const { end, start } = addBumpers(container, config);
  const move = (event: KeyboardEvent) => {
    if (!isTab(event)) {
      return;
    }
    const active = activeBeside(container);
    const stops = all();
    const before = stops.indexOf(start);
    const after = stops.indexOf(end);
    if (event.shiftKey && active === start) {
      go(opener, event);
    } else if (event.shiftKey && active === end) {
      go(stops.at(before - 1), event);
    } else if (!event.shiftKey && active === end) {
      go(stops[stops.indexOf(opener) + 1], event);
    } else if (!event.shiftKey && active === start) {
      go(stops[after >= stops.length - 1 ? 0 : after + 1], event);
    }
  };
  document.addEventListener("keydown", move, { signal });
  document.addEventListener("keyup", move, { signal });
  opener.addEventListener(
    "keydown",
    (event) => {
      if (isTab(event) && !event.shiftKey) {
        go(insideGuides()[0], event);
      }
    },
    { signal }
  );
  opener.addEventListener(
    "focus",
    (event) => {
      const { relatedTarget } = event;
      const isFromBelow =
        relatedTarget instanceof Element &&
        relatedTarget !== start &&
        // oxlint-disable-next-line no-bitwise -- The DOM answers with a bit mask.
        opener.compareDocumentPosition(relatedTarget) &
          Node.DOCUMENT_POSITION_FOLLOWING;
      if (isFromBelow) {
        go(insideGuides().at(-1), event);
      }
    },
    { signal }
  );
};
