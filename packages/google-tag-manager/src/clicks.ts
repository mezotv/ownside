import { withoutFragment } from "./addresses.js";
import { describeElement, elementText } from "./elements.js";
import {
  callbackFields,
  concerned,
  onceOrAfter,
  readWaiting,
  sharedListener,
} from "./listener.js";
import type { ListenerContext, Waiting } from "./listener.js";

export const listenForClicks = sharedListener(
  (trigger) => trigger,
  ({ push, signal }, triggers) => {
    document.addEventListener(
      "click",
      ({ target }) => {
        if (target instanceof Element) {
          push(describeElement("gtm.click", target, triggers));
        }
      },
      { capture: true, signal }
    );
  }
);

const sameFrame = /^_(?:self|parent|top)$/u;
const pageScheme = /^(?:https?:\/\/|file:\/\/|javascript:)/u;
/** Whether a click makes this tab leave the page. */
const leavesPage = (event: MouseEvent, link: Element) => {
  const href = link.getAttribute("href") ?? "";
  const target = link.getAttribute("target");
  const isModified =
    event.button === 1 ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.metaKey;
  const isOther = href.includes(":") && !pageScheme.test(href);
  if (isModified || isOther || (target && !sameFrame.test(target))) {
    return false;
  }
  const isFragment =
    href.includes("#") &&
    withoutFragment(new URL(href, document.baseURI).href) ===
      withoutFragment(location.href);
  return !isFragment;
};

/** Go where the click would have gone, in the way that the link asks for. */
const follow = (link: Element, event: MouseEvent, repeats: WeakSet<Event>) => {
  const relations = (link.getAttribute("rel") ?? "")
    .toLowerCase()
    .split(/\s+/u);
  if (
    relations.includes("noreferrer") ||
    link.getAttribute("referrerpolicy")?.trim()
  ) {
    // Only a click follows what the link says about the address of this page.
    const repeat = new MouseEvent(event.type, {
      bubbles: true,
      cancelable: true,
    });
    repeats.add(repeat);
    event.target?.dispatchEvent(repeat);
    return;
  }
  const frames = new Map([
    ["_parent", window.parent],
    ["_top", window.top ?? window],
  ]);
  const frame = frames.get(link.getAttribute("target") ?? "") ?? window;
  frame.location.assign(
    new URL(link.getAttribute("href") ?? "", document.baseURI).href
  );
};

const attachLinks = (
  { push, signal, subscribers }: ListenerContext,
  triggers: readonly Waiting[]
) => {
  const repeats = new WeakSet<Event>();
  const listen = (event: MouseEvent) => {
    const { defaultPrevented: isPrevented, target } = event;
    const link = target instanceof Element ? target.closest("a, area") : null;
    const { ids, wait } = concerned(triggers, isPrevented);
    if (!link || event.button === 2 || repeats.has(event) || !ids.length) {
      return;
    }
    const isLeaving = leavesPage(event, link);
    const message = {
      ...describeElement("gtm.linkClick", link, ids),
      "gtm.elementText": elementText(link),
      "gtm.willOpenInNewWindow": !isLeaving,
    };
    if (!isLeaving || isPrevented || !wait || !link.hasAttribute("href")) {
      push(Object.assign(message, callbackFields(wait)));
      return;
    }
    let isHeld = true;
    const proceed = onceOrAfter(wait, subscribers(), () => {
      if (isHeld) {
        follow(link, event, repeats);
      }
    });
    if (push(Object.assign(message, callbackFields(wait, proceed)))) {
      isHeld = false;
    } else {
      event.preventDefault();
    }
  };
  document.addEventListener("click", listen, { signal });
  document.addEventListener("auxclick", listen, { signal });
};

export const listenForLinks = sharedListener(readWaiting, attachLinks);
