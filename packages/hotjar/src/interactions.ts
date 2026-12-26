import { every } from "@ownside/core/client";
import { documentHeight } from "@ownside/core/page";

import type { Clock, KeyPress } from "./events.js";
import { maskField, maskWords } from "./privacy.js";
import type { Privacy } from "./privacy.js";
import { fullSelector, shortSelector } from "./selector.js";
import type { Stream } from "./stream.js";

const sampleInterval = 100;
const resizeInterval = 1000;
const longestText = 100;
const mostKeys = 500;

export const targetOf = (event: Event) => {
  const [target] = event.composedPath();
  return target instanceof Element ? target : undefined;
};
/** The position of an element on the page. */
export const pageOffset = (element: Element) => {
  const { left, top } = element.getBoundingClientRect();
  return { left: left + window.scrollX, top: top + window.scrollY };
};
export const windowSize = () => ({
  height: window.innerHeight || document.documentElement.clientHeight,
  width: window.innerWidth || document.documentElement.clientWidth,
});
/** How far down the page the visitor can see, from 0 to 1000. */
export const visibleBottom = () =>
  Math.min(
    1000,
    Math.trunc(
      (1000 * (window.scrollY + windowSize().height)) / documentHeight()
    )
  );

/** Show the text of a click on a button or link, unless it is private. */
const clickedText = (privacy: Privacy, target: Element) => {
  const near = [
    target,
    target.parentElement,
    target.parentElement?.parentElement,
  ];
  if (!near.some((element) => element?.matches("a,button"))) {
    return null;
  }
  return privacy.clickedText(target).trim().slice(0, longestText) || null;
};
const isField = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** Record what the visitor does with the pointer, the keyboard and the window. */
export const watchInteractions = (
  signal: AbortSignal,
  now: Clock,
  privacy: Privacy,
  stream: Stream,
  isRecording: () => boolean
) => {
  const listen = <Name extends keyof DocumentEventMap>(
    name: Name,
    listener: (event: DocumentEventMap[Name]) => void
  ) => {
    document.addEventListener(
      name,
      (event) => {
        if (isRecording()) {
          listener(event);
        }
      },
      { capture: true, signal }
    );
  };

  const watchPointer = () => {
    let pointer: MouseEvent | undefined;
    let locateNextClick = false;

    listen("mousemove", (event) => {
      pointer = event;
    });
    listen("mousedown", (event) => {
      const target = targetOf(event);
      if (!target) {
        return;
      }
      if (locateNextClick) {
        pointer = event;
        locateNextClick = false;
      }
      const offset = pageOffset(target);
      stream.append("mouse_click", {
        full_selector: fullSelector(target),
        offset_x: event.pageX - offset.left,
        offset_y: event.pageY - offset.top,
        page_x: event.pageX,
        page_y: event.pageY,
        selector: shortSelector(target),
        text: clickedText(privacy, target),
        ...now(),
      });
      stream.flush();
    });
    every(signal, sampleInterval, () => {
      if (!pointer || !isRecording()) {
        return;
      }
      const { clientX, clientY, pageX, pageY } = pointer;
      pointer = undefined;
      const target = document.elementFromPoint(clientX, clientY);
      if (!target) {
        return;
      }
      const offset = pageOffset(target);
      stream.append("mouse_move", { ...now(), x: clientX, y: clientY });
      stream.append("relative_mouse_move", {
        ...now(),
        offset_x: pageX - Math.trunc(offset.left),
        offset_y: pageY - Math.trunc(offset.top),
        selector: shortSelector(target),
      });
    });
    return () => {
      locateNextClick = true;
    };
  };

  /** Clicks inside a frame do not reach the page. Only frames of this site allow access. */
  const watchFrames = () => {
    for (const frame of document.querySelectorAll("iframe")) {
      if (frame.src.includes(location.origin)) {
        try {
          frame.contentWindow?.addEventListener(
            "mousedown",
            ({ pageX, pageY }) => {
              if (isRecording()) {
                stream.append("mouse_click", {
                  offset_x: pageX,
                  offset_y: pageY,
                  selector: shortSelector(frame),
                  ...now(),
                });
                stream.flush();
              }
            },
            { signal }
          );
        } catch {
          // The frame has moved to another site.
        }
      }
    }
  };

  const watchKeys = () => {
    let presses: (KeyPress & { type: string })[] = [];
    let hidden = false;

    listen("input", ({ target }) => {
      if (isField(target)) {
        hidden ||= privacy.isHidden(target);
        presses.push({
          ...now(),
          selector: shortSelector(target),
          suppression: hidden ? "full" : "none",
          text: target.value,
          type: target.type,
        });
      }
    });
    /** Spread the masked text over the typing time, which hides the real rhythm. */
    const disguise = (): KeyPress[] => {
      const [first] = presses;
      const last = presses.at(-1);
      if (!first || !last) {
        return [];
      }
      const text = maskField(first.type, last.text);
      const step = Math.floor(
        (last.time - first.time) / Math.max(text.length, 1)
      );
      const { selector } = first;
      const typed = Array.from(
        { length: Math.min(text.length - 1, mostKeys) },
        (_, index): KeyPress => ({
          selector,
          suppression: "full",
          text: text.slice(0, index + 1),
          time: first.time + step * index,
          timestamp: first.timestamp + step * index,
        })
      );
      const { type: _type, ...final } = last;
      return [...typed, { ...final, text }];
    };
    listen("blur", ({ target }) => {
      if (isField(target) && presses.length > 0) {
        // The page can hide a field, or the visitor can enter an address, after the first keys.
        hidden ||= privacy.isHidden(target);
        stream.set(
          "key_press",
          hidden
            ? disguise()
            : presses.map(({ type: _type, ...press }) => press)
        );
        stream.flush();
        presses = [];
        hidden = false;
      }
    });
  };

  const watchChoices = () => {
    listen("change", ({ target }) => {
      if (target instanceof HTMLSelectElement) {
        const show = privacy.hidesChoice(target)
          ? maskWords
          : (value: string) => value;
        stream.set("select_change", {
          selector: shortSelector(target),
          value: target.multiple
            ? Array.from(target.selectedOptions, ({ value }) => show(value))
            : show(target.value),
          ...now(),
        });
        stream.flush();
      } else if (
        target instanceof HTMLInputElement &&
        /^(?:checkbox|radio)$/u.test(target.type) &&
        !privacy.hidesChoice(target)
      ) {
        stream.set("input_choice_change", {
          selector: shortSelector(target),
          value: target.checked,
          ...now(),
        });
        stream.flush();
      }
    });
  };

  const watchClipboard = () => {
    for (const action of ["copy", "cut", "paste"] as const) {
      listen(action, () => {
        stream.set("clipboard", { ...now(), action });
        stream.flush();
      });
    }
  };

  const watchScroll = () => {
    let scrolled: Element | Window | undefined =
      window.scrollY === 0 ? undefined : window;
    let reach = 0;
    const onScroll = ({ target }: Event) => {
      scrolled = target instanceof Element ? target : window;
    };
    const onReach = () => {
      const bottom = visibleBottom();
      if (isRecording() && bottom > reach) {
        reach = bottom;
        stream.set("scroll_reach", { ...now(), max_bottom: bottom });
      }
    };
    window.addEventListener("scroll", onScroll, { capture: true, signal });
    window.addEventListener("scroll", onReach, { signal });
    window.addEventListener("resize", onReach, { signal });
    every(signal, sampleInterval, () => {
      if (!scrolled || !isRecording()) {
        return;
      }
      const target = scrolled;
      scrolled = undefined;
      const moment = now();
      stream.append(
        "scroll",
        target instanceof Element
          ? {
              elem: shortSelector(target),
              ...moment,
              x: target.scrollLeft,
              y: target.scrollTop,
            }
          : {
              elem: "window",
              ...moment,
              x: window.scrollX,
              y: window.scrollY,
            }
      );
    });
    return {
      /** Scroll events in a shadow root do not leave it. */
      observeRoot: (root: ShadowRoot) =>
        root.addEventListener("scroll", onScroll, { capture: true, signal }),
      reportPosition() {
        scrolled = window;
      },
    };
  };

  const watchWindow = () => {
    let size = windowSize();
    every(signal, resizeInterval, () => {
      const { height, width } = windowSize();
      if (height !== size.height || width !== size.width) {
        size = { height, width };
        if (isRecording()) {
          stream.append("viewport_resize", { ...now(), h: height, w: width });
          stream.flush();
        }
      }
    });
    document.addEventListener(
      "visibilitychange",
      () => {
        stream.append("page_visibility", {
          ...now(),
          page_visible: !document.hidden,
        });
        stream.flush();
      },
      { signal }
    );
  };

  const locateNextClick = watchPointer();
  watchFrames();
  watchKeys();
  watchChoices();
  watchClipboard();
  watchWindow();
  const { observeRoot, reportPosition } = watchScroll();
  return {
    observeRoot,
    /** Tell where the visitor was when a new session follows an idle one. */
    resume() {
      reportPosition();
      locateNextClick();
    },
  };
};
export type Interactions = ReturnType<typeof watchInteractions>;
