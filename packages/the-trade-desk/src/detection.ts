import type { UidConfig } from "./types.js";

const email =
  /[^\s@<>()[\].,;:"]+(?:\.[^\s@<>()[\].,;:"]+)*@(?:[^\s@<>()[\].,;:"]+\.)+[^\s@<>()[\].,;:"]{2,}/u;
const throttle = 500;
const watched = { attributes: true, childList: true, subtree: true };

const eventOf = ({ detectionEventType: type }: UidConfig) => {
  if (type === "click" || type === "onclick") {
    return "click";
  }
  return type === "submit" || type === "onsubmit" ? "submit" : undefined;
};

type Root = Document | ShadowRoot;
const shadowsOf = (root: Root): Root[] =>
  [...root.querySelectorAll("*")].flatMap(({ shadowRoot }) =>
    shadowRoot ? [shadowRoot, ...shadowsOf(shadowRoot)] : []
  );
/** The browser gives no document for a frame of another origin. */
const framesOf = (root: Root) =>
  [...root.querySelectorAll("iframe")].flatMap((frame) =>
    frame.contentDocument ? [{ content: frame.contentDocument, frame }] : []
  );

const select = (roots: readonly Root[], selectors: readonly string[]) => {
  const found = new Set<Element>();
  for (const root of roots) {
    for (const selector of selectors) {
      try {
        for (const element of root.querySelectorAll(selector)) {
          found.add(element);
        }
      } catch {
        // The browser does not understand this selector.
      }
    }
  }
  return found;
};

// Elements in frames have constructors of their own, so compare names.
const isInput = (element: Element): element is HTMLInputElement =>
  element.localName === "input";
const emailIn = (elements: Iterable<Element>) => {
  for (const element of elements) {
    if (isInput(element) && element.type !== "password") {
      const address = email.exec(element.value)?.[0];
      if (address) {
        return address.toLowerCase();
      }
    }
  }
};

/**
 * Look for an email address in the elements that the configuration selects, when
 * the visitor uses one of them. The search ends once an address has been accepted.
 */
export const detectEmail = (
  parent: AbortSignal,
  config: UidConfig,
  accept: (address: string) => Promise<void>
) => {
  const type = eventOf(config);
  const selectors = config.cssSelectors ?? [];
  const subjects = config.detectionSubject ?? [];
  if (!type || selectors.length === 0 || !subjects.includes("email")) {
    return;
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  const attached = new WeakSet<EventTarget>();
  let elements = new Set<Element>();
  let busy = false;
  const search = async () => {
    const address = busy ? undefined : emailIn(elements);
    if (!address) {
      return;
    }
    busy = true;
    try {
      await accept(address);
      controller.abort();
    } catch {
      // The next event can try another address.
    }
    busy = false;
  };
  const once = (target: EventTarget, attach: () => void) => {
    if (!attached.has(target)) {
      attached.add(target);
      attach();
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const changes = new EventTarget();
  const observer = config.detectDynamicNodes
    ? new MutationObserver(() => changes.dispatchEvent(new Event("change")))
    : undefined;
  const scan = () => {
    const own = [document, ...shadowsOf(document)];
    const frames = own.flatMap(framesOf);
    const roots = [...own, ...frames.map(({ content }) => content)];
    elements = select(roots, selectors);
    for (const element of elements) {
      once(element, () =>
        element.addEventListener(type, search, { capture: true, signal })
      );
    }
    for (const { frame } of frames) {
      once(frame, () => frame.addEventListener("load", scan, { signal }));
    }
    for (const root of own) {
      once(root, () => observer?.observe(root, watched));
    }
  };
  changes.addEventListener("change", () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      scan();
    }, throttle);
  });
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      observer?.disconnect();
    },
    { once: true }
  );
  scan();
};
