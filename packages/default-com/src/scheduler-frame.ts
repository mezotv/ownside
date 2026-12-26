import { later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import type { Cover, FrameWatcher } from "./presentation.js";
import type { SchedulerBus } from "./scheduler-bus.js";
import { closeLink, parseClose } from "./scheduler-links.js";
import type { HandoffConfig } from "./settings.js";
import { afterPaint, eachFrame } from "./visibility.js";

const loadLimit = 10_000;
const configTimes = [0, 100, 300, 500, 1000, 1500, 2000];
const noteMark = "data-default-not-booked-message";

/** A scheduler may run scripts, open links and copy text, but not leave its frame. */
export const restrictFrame = (frame: HTMLIFrameElement) => {
  frame.setAttribute(
    "sandbox",
    "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
  );
  frame.setAttribute("allow", "clipboard-write");
};
export const createFrame = (address: string, styles: string) => {
  const frame = document.createElement("iframe");
  frame.src = address;
  frame.style.cssText = styles;
  restrictFrame(frame);
  return frame;
};

export const clearNotes = (place: Element) => {
  for (const child of place.children) {
    if (child.hasAttribute(noteMark)) {
      child.remove();
    }
  }
};
const addNote = (text: string, place: Element, isInline: boolean) => {
  clearNotes(place);
  const note = document.createElement("p");
  note.setAttribute(noteMark, "");
  note.textContent = text;
  note.style.cssText = `margin:${isInline ? "0" : "16px"};padding:16px;white-space:pre-wrap`;
  if (isInline) {
    place.append(note);
  } else {
    place.prepend(note);
  }
};

interface FrameOptions {
  bus: SchedulerBus;
  config: HandoffConfig | undefined;
  cover: Cover | undefined;
  frame: HTMLIFrameElement;
  isReused?: boolean;
  /** Where to say that no meeting was booked. */
  note: { isInline: boolean; place: Element };
  /** Make the frame visible. */
  present: () => void;
  reject: (reason: string) => void;
  remove: () => void;
  signal: AbortSignal;
  watcher: FrameWatcher | undefined;
}
/** Run a scheduler inside a frame until it closes. */
export const followFrame = ({
  bus,
  config,
  cover,
  frame,
  isReused = false,
  note,
  present,
  reject,
  remove,
  signal: lifetime,
  watcher,
}: FrameOptions) => {
  const closed = new AbortController();
  const signal = AbortSignal.any([lifetime, closed.signal]);
  const { origin } = new URL(frame.src);
  const wasCovered = cover?.isVisible() ?? false;
  let isBooked = false;
  let hasFailed = false;
  let hasLoaded = false;
  let isPresented = false;

  const close = (reason = "closed") => {
    if (closed.signal.aborted) {
      return;
    }
    closed.abort();
    watcher?.closed(reason);
    cover?.lift();
    remove();
  };
  const fail = () => {
    if (!hasLoaded && !hasFailed) {
      hasFailed = true;
      reject("scheduler_frame_failed");
    }
  };
  /** Show the scheduler once the loading screen is gone. */
  const reveal = () => {
    if (isPresented || signal.aborted) {
      return;
    }
    if (cover && !cover.isCurrent()) {
      close();
      return;
    }
    isPresented = true;
    cover?.lift();
    eachFrame(signal, () => {
      if (cover?.isVisible()) {
        return false;
      }
      present();
      watcher?.revealed();
      return true;
    });
  };
  /** Follow the link that the scheduler named, or say that nothing was booked. */
  const finish = (link?: string) => {
    if (link) {
      const target = closeLink(link, config);
      if (target) {
        location.href = target;
      } else {
        reject("close_redirect_rejected");
      }
    }
    const isSettled = isBooked || link || config?.redirectOnNotBooked;
    if (config?.messageOnNotBooked && !isSettled) {
      addNote(config.messageOnNotBooked, note.place, note.isInline);
    }
  };

  bus.allow(origin);
  bus.pin(frame, isReused, signal);
  bus.listen("displayed", () => afterPaint(signal, reveal), { frame, signal });
  bus.listen("meeting_booked", () => (isBooked = true), { frame, signal });
  frame.addEventListener(
    "load",
    () => {
      hasLoaded = true;
      for (const time of config ? configTimes : []) {
        later(signal, time, () =>
          frame.contentWindow?.postMessage(
            { config, type: "__default_scheduler_handoff__" },
            origin
          )
        );
      }
    },
    { signal }
  );
  frame.addEventListener("error", fail, { signal });
  window.addEventListener(
    "message",
    ({ data, origin: sender, source }: MessageEvent<Value>) => {
      if (sender !== origin || source !== frame.contentWindow) {
        return;
      }
      const request = parseClose(data);
      if (request && bus.acceptsClose(frame, request.mountId)) {
        close();
        finish(request.link);
      }
    },
    { signal }
  );
  later(signal, loadLimit, fail);
  cover?.onInvalid(signal, close);
  lifetime.addEventListener("abort", () => close(), {
    once: true,
    signal: closed.signal,
  });
  return {
    close,
    finish,
    get isOpen() {
      return !closed.signal.aborted;
    },
    /** Tell the report that the frame is on the page. */
    mounted() {
      if (!closed.signal.aborted) {
        watcher?.mounted(frame, isReused);
      }
    },
    reveal,
    signal,
    wasCovered,
  };
};
