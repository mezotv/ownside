import { later } from "@ownside/core/client";

import type { AttributionKeeper } from "./attribution.js";
import { resolveMode } from "./loader-theme.js";
import type { LoaderManager } from "./loader.js";
import { findTarget, holdPosition } from "./positioning.js";
import type { Cover, FrameWatcher } from "./presentation.js";
import type { SchedulerBus } from "./scheduler-bus.js";
import {
  clearNotes,
  createFrame,
  followFrame,
  restrictFrame,
} from "./scheduler-frame.js";
import { embedAddress, schedulerUrl, withMount } from "./scheduler-links.js";
import type { DisplayMode, HandoffConfig, SchedulerLook } from "./settings.js";
import { afterPaint } from "./visibility.js";

const automaticId = "__DEFAULT_IFRAME__";
const modalId = "__default_scheduler_modal__";
const loadLimit = 10_000;
const plainStyles = "border: none; display: block; height: 100%; width: 100%;";

export interface ShowOptions {
  background?: SchedulerLook["background"] | undefined;
  config?: HandoffConfig | undefined;
  cover?: Cover | undefined;
  theme?: SchedulerLook["theme"] | undefined;
  watcher?: FrameWatcher | undefined;
}
type Close = (reason?: string) => void;
interface SchedulerContext {
  attribution: AttributionKeeper;
  bus: SchedulerBus;
  loaders: LoaderManager;
  reject: (reason: string) => void;
  signal: AbortSignal;
}
const nothing: Close = () => {
  // No scheduler was opened.
};

/** Cover a frame until its page has loaded. */
const addPlaceholder = (
  frame: HTMLIFrameElement,
  place: HTMLElement,
  signal: AbortSignal,
  shown: () => void
) => {
  const note = document.createElement("div");
  note.role = "status";
  note.textContent = "Loading scheduler...";
  note.style.cssText =
    "align-items:center;background:#fff;color:#111;display:flex;font:14px system-ui,sans-serif;inset:0;justify-content:center;position:absolute;z-index:0";
  frame.style.opacity = "0";
  frame.style.transition = "opacity 120ms ease";
  place.append(note);
  frame.addEventListener(
    "load",
    () => {
      note.remove();
      frame.style.opacity = "1";
      shown();
    },
    { once: true, signal }
  );
};

/** Open schedulers over the page, in an element or in a frame of the page. */
export const schedulers = (context: SchedulerContext) => {
  const { attribution, bus, loaders, reject, signal: lifetime } = context;
  let closeModal: Close = nothing;
  const inline = new Map<Element, Close>();

  /** Check the address, and drop the loading screen if it must not open. */
  const check = (address: string, { cover, watcher }: ShowOptions) => {
    if (cover && !cover.isCurrent()) {
      watcher?.skipped("superseded_response");
      return null;
    }
    const url = schedulerUrl(address, reject);
    if (!url) {
      cover?.refuse();
    }
    return url;
  };

  /** Open a scheduler after a form that the page submitted. Escape closes it. */
  const showAutomatic = (
    address: string,
    options: ShowOptions & { target?: HTMLElement | undefined }
  ) => {
    const { config, cover, target, theme, watcher } = options;
    if (document.querySelector(`#${automaticId}`)) {
      watcher?.skipped("already_open");
      cover?.lift();
      return true;
    }
    const url = check(address, options);
    if (!url) {
      return false;
    }
    const place = target ?? document.body;
    clearNotes(place);
    const frame = createFrame(
      withMount(
        embedAddress(url, attribution, {
          isInline: target !== undefined,
          theme,
        })
      ),
      `background: transparent; border: none; left: 0px; position: ${target ? "absolute" : "fixed"}; top: 0px; visibility: hidden;${target ? "" : " z-index: 999998;"}`
    );
    frame.id = automaticId;
    frame.height = "100%";
    frame.width = "100%";
    const view = followFrame({
      bus,
      config,
      cover,
      frame,
      note: { isInline: target !== undefined, place },
      present: () => {
        frame.style.visibility = "visible";
      },
      reject,
      remove: () => frame.remove(),
      signal: lifetime,
      watcher,
    });
    const { signal } = view;
    if (target) {
      holdPosition(target, signal);
    }
    frame.addEventListener("load", () => afterPaint(signal, view.reveal), {
      signal,
    });
    frame.addEventListener("error", () => view.close("frame_failed"), {
      signal,
    });
    bus.listen(
      "closed",
      () => {
        if (!config?.redirectOnNotBooked) {
          view.close();
          view.finish();
        }
      },
      { frame, signal }
    );
    document.addEventListener(
      "keydown",
      ({ key }) => {
        if (key === "Escape") {
          view.close();
        }
      },
      { signal }
    );
    place.append(frame);
    view.mounted();
    return view.isOpen;
  };

  const showModal = (address: string, options: ShowOptions): Close => {
    const { config, cover, theme, watcher } = options;
    const url = check(address, options);
    if (!url) {
      return nothing;
    }
    closeModal();
    document.querySelector(`#${modalId}`)?.remove();
    clearNotes(document.body);
    const frame = createFrame(
      withMount(embedAddress(url, attribution, { theme })),
      `background: transparent; ${plainStyles} inset: 0px; position: absolute;`
    );
    frame.title = "Scheduler";
    frame.setAttribute("allowtransparency", "true");
    const modal = document.createElement("div");
    modal.id = modalId;
    modal.style.cssText =
      "background: transparent; inset: 0px; position: fixed; z-index: 2147483646;";
    const view = followFrame({
      bus,
      config,
      cover,
      frame,
      note: { isInline: false, place: document.body },
      present: () => {
        modal.style.visibility = "visible";
      },
      reject,
      remove() {
        modal.remove();
        if (closeModal === view.close) {
          closeModal = nothing;
        }
      },
      signal: lifetime,
      watcher,
    });
    const { signal } = view;
    if (view.wasCovered) {
      modal.style.visibility = "hidden";
      later(signal, loadLimit, view.reveal);
    } else {
      addPlaceholder(frame, modal, signal, view.reveal);
    }
    frame.addEventListener("load", () => afterPaint(signal, view.reveal), {
      signal,
    });
    frame.addEventListener("error", () => view.close("frame_failed"), {
      signal,
    });
    for (const type of [
      "meeting_booked",
      "meeting_cancelled",
      "meeting_timeout",
      "closed",
    ] as const) {
      const isRedirected =
        (type === "meeting_booked" && config?.redirectOnBooked) ||
        (type === "closed" && config?.redirectOnNotBooked);
      if (!isRedirected) {
        bus.listen(
          type,
          () => {
            view.close();
            if (type === "closed") {
              view.finish();
            }
          },
          { frame, signal }
        );
      }
    }
    modal.append(frame);
    document.body.append(modal);
    closeModal = view.close;
    view.mounted();
    return view.close;
  };

  /** Point a frame of the page to the scheduler. */
  const showInFrame = (
    frame: HTMLIFrameElement,
    address: string,
    { config, cover, watcher }: ShowOptions
  ): Close => {
    const isReused = Boolean(frame.src) && frame.src !== "about:blank";
    const place = frame.parentElement ?? document.body;
    clearNotes(place);
    inline.get(frame)?.();
    restrictFrame(frame);
    frame.src = address;
    const view = followFrame({
      bus,
      config,
      cover,
      frame,
      isReused,
      note: { isInline: true, place },
      present: () => {
        // The page decides whether its frame can be seen.
      },
      reject,
      remove() {
        frame.removeAttribute("src");
        inline.delete(frame);
      },
      signal: lifetime,
      watcher,
    });
    inline.set(frame, view.close);
    view.mounted();
    if (view.wasCovered) {
      frame.addEventListener("load", view.reveal, { signal: view.signal });
    } else {
      view.reveal();
    }
    return view.close;
  };

  const showInline = (
    address: string,
    target: Element | string | undefined,
    hasLoader: boolean,
    options: ShowOptions
  ): Close => {
    const { background, config, theme, watcher } = options;
    const url = check(address, options);
    if (!url) {
      return nothing;
    }
    const place = findTarget(target);
    if (!place) {
      options.cover?.lift();
      return nothing;
    }
    const source = withMount(
      embedAddress(url, attribution, { background, isInline: true, theme })
    );
    if (place instanceof HTMLIFrameElement) {
      return showInFrame(place, source, options);
    }
    inline.get(place)?.();
    clearNotes(place);
    const cover =
      options.cover ??
      (hasLoader
        ? loaders.open({
            isShown: true,
            mode: resolveMode(theme),
            target: place,
          }).cover
        : undefined);
    const frame = createFrame(source, plainStyles);
    const holder = document.createElement("div");
    holder.style.cssText = "height: 100%; position: relative; width: 100%;";
    const view = followFrame({
      bus,
      config,
      cover,
      frame,
      note: { isInline: true, place },
      present: () => {
        frame.style.opacity = "1";
      },
      reject,
      remove() {
        holder.remove();
        inline.delete(place);
      },
      signal: lifetime,
      watcher,
    });
    inline.set(place, view.close);
    addPlaceholder(frame, holder, view.signal, view.reveal);
    holder.append(frame);
    place.append(holder);
    view.mounted();
    return view.close;
  };
  return {
    /** Open a scheduler in the way that the page chose. */
    show(address: string, mode: DisplayMode, options: ShowOptions): Close {
      if (mode === false) {
        return nothing;
      }
      return mode === true
        ? showModal(address, options)
        : showInline(address, mode.target, mode.loader ?? false, options);
    },
    showAutomatic,
  };
};
export type Schedulers = ReturnType<typeof schedulers>;
