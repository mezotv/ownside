import { later } from "@ownside/core/client";

const mostElements = 20;
const closeDelay = 250;

interface Entry {
  /** Time at which the last element disappeared. */
  closedAt?: number | undefined;
  cancelClose?: (() => void) | undefined;
  elements: Set<Element>;
  hasWarned: boolean;
  intersecting: Set<Element>;
  openedAt?: number | undefined;
  visible: Set<Element>;
}
interface DurationHooks {
  isVisible: (element: Element) => boolean;
  /** The element still fits the filter after the page changed. */
  matches: (uuid: string, element: Element) => boolean;
  onClose: (uuid: string, duration: number, time: number) => void;
  onLimit: (uuid: string) => void;
}

/** Measure how long the elements of a filter stay in view. */
export const createDurations = (
  { isVisible, matches, onClose, onLimit }: DurationHooks,
  parent: AbortSignal
) => {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, parent]);
  const entries = new Map<string, Entry>();
  const owners = new WeakMap<Element, Set<string>>();
  let frame: number | undefined;

  const close = (uuid: string, entry: Entry, time: number) => {
    entry.cancelClose?.();
    entry.cancelClose = undefined;
    entry.closedAt = undefined;
    const { openedAt } = entry;
    entry.openedAt = undefined;
    if (openedAt !== undefined && time > openedAt) {
      onClose(uuid, time - openedAt, time);
    }
  };
  const show = (entry: Entry, element: Element) => {
    entry.visible.add(element);
    entry.cancelClose?.();
    entry.cancelClose = undefined;
    entry.closedAt = undefined;
    if (document.visibilityState !== "hidden") {
      entry.openedAt ??= Date.now();
    }
  };
  const hide = (uuid: string, entry: Entry, element: Element) => {
    entry.visible.delete(element);
    if (
      entry.visible.size > 0 ||
      entry.openedAt === undefined ||
      entry.cancelClose
    ) {
      return;
    }
    const time = Date.now();
    entry.closedAt = time;
    entry.cancelClose = later(signal, closeDelay, () =>
      close(uuid, entry, time)
    );
  };
  const observer = new IntersectionObserver((changes) => {
    for (const { isIntersecting, target } of changes) {
      const isShown = isIntersecting && isVisible(target);
      for (const uuid of owners.get(target) ?? []) {
        const entry = entries.get(uuid);
        if (!entry) {
          continue;
        }
        if (isIntersecting) {
          entry.intersecting.add(target);
        } else {
          entry.intersecting.delete(target);
        }
        if (isShown) {
          show(entry, target);
        } else {
          hide(uuid, entry, target);
        }
      }
    }
  });
  const forget = (uuid: string, entry: Entry, element: Element) => {
    entry.elements.delete(element);
    entry.intersecting.delete(element);
    const known = owners.get(element);
    known?.delete(uuid);
    if (known?.size === 0) {
      observer.unobserve(element);
    }
    if (entry.visible.has(element)) {
      hide(uuid, entry, element);
    }
  };
  const recheck = () => {
    frame = undefined;
    for (const [uuid, entry] of entries) {
      for (const element of entry.elements) {
        if (!element.isConnected || !matches(uuid, element)) {
          forget(uuid, entry, element);
        } else if (entry.intersecting.has(element) && isVisible(element)) {
          show(entry, element);
        } else if (entry.visible.has(element)) {
          hide(uuid, entry, element);
        }
      }
    }
  };
  const flush = () => {
    for (const [uuid, entry] of entries) {
      close(uuid, entry, entry.closedAt ?? Date.now());
    }
  };
  document.addEventListener(
    "visibilitychange",
    () => {
      const now = Date.now();
      const isHidden = document.visibilityState === "hidden";
      for (const [uuid, entry] of entries) {
        if (isHidden) {
          close(uuid, entry, now);
        } else if (entry.visible.size > 0) {
          entry.openedAt ??= now;
        }
      }
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      cancelAnimationFrame(frame ?? 0);
    },
    { once: true }
  );
  const track = (entry: Entry, uuid: string, element: Element) => {
    entry.elements.add(element);
    const known = owners.get(element);
    if (!known || known.size === 0) {
      owners.set(element, new Set([uuid]));
      observer.observe(element);
      return;
    }
    // An observed element reports no change to the filters that join later.
    const isInView = [...known].some((other) =>
      entries.get(other)?.intersecting.has(element)
    );
    known.add(uuid);
    if (isInView) {
      entry.intersecting.add(element);
      if (isVisible(element)) {
        show(entry, element);
      }
    }
  };

  return {
    dispose: () => controller.abort(),
    /** Report the elements that are still in view. */
    flush,
    onDomChange() {
      frame ??= requestAnimationFrame(recheck);
    },
    register(uuid: string, element: Element) {
      const entry = entries.get(uuid) ?? {
        elements: new Set(),
        hasWarned: false,
        intersecting: new Set(),
        visible: new Set(),
      };
      entries.set(uuid, entry);
      if (entry.elements.has(element)) {
        return;
      }
      if (entry.elements.size < mostElements) {
        track(entry, uuid, element);
      } else if (!entry.hasWarned) {
        entry.hasWarned = true;
        onLimit(uuid);
      }
    },
  };
};
export type Durations = ReturnType<typeof createDurations>;
