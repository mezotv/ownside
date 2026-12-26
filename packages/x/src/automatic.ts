import { memberOf } from "@ownside/core/forms";

import { watchLayer } from "./layer.js";
import type { PastEntries } from "./layer.js";
import { excludedMatchingIds, restrictedLocale } from "./matching.js";
import type { XPixelEvent } from "./parameters.js";

export type XSetting =
  | "autoConfig"
  | "autoAdvancedMatching"
  | "autoDwellTracking"
  | "dataLayerTracking";
const letters = /[A-Za-z]/u;
const whitespace = /\s+/gu;

export const automatic = function automatic(
  win: Window,
  signal: AbortSignal,
  layer: boolean,
  past?: PastEntries
) {
  let handler:
    | ((id: string, name: string, data: XPixelEvent) => void)
    | undefined;
  const subscribe = (onEvent: NonNullable<typeof handler>) => {
    handler = onEvent;
  };
  const emit = (id: string, name: string, data: XPixelEvent) =>
    handler?.(id, name, data);
  const doc = win.document;
  const ids = new Set<string>();
  const disabled = new Map<string, Set<XSetting>>();
  const matchingAllowed = new Set<string>();
  const reported = new Map<string, number>();
  const options = { signal };
  let lastClick = 0;
  let clicks = 0;
  let left = false;
  let dwell = false;
  let leaves = 0;
  let hiddenLeaves = 0;
  let timer: number | undefined;
  let blurTimer: number | undefined;
  let frameTimer: number | undefined;
  const topLevel = win.top === win;
  const hasFocus = () => {
    try {
      return doc.hasFocus();
    } catch {
      return true;
    }
  };
  let focused = true;
  let visibleTime = 0;
  let activeTime = 0;
  let activeSince: number | undefined;
  let visibleSince: number | undefined;
  const enabled = function enabled(id: string, setting: XSetting) {
    return !disabled.get(id)?.has(setting);
  };
  const click = function click(event: MouseEvent) {
    const now = Date.now();
    if (
      clicks >= 10 ||
      now - lastClick < 1000 ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const element = memberOf(event.target, "closest").call(
      event.target,
      'button,input[type="button"],input[type="submit"],input[type="reset"]'
    );
    if (!element) {
      return;
    }
    const value = (
      element instanceof HTMLInputElement
        ? element.value
        : (element.textContent ?? "")
    )
      .trim()
      .replaceAll(whitespace, " ")
      .slice(0, 200);
    if (!letters.test(value)) {
      return;
    }
    clicks += 1;
    lastClick = now;
    for (const id of ids) {
      if (enabled(id, "autoConfig")) {
        emit(id, "autobuttonclick", { value });
      }
    }
  };
  const onDwell = function onDwell() {
    if (left || doc.hidden || signal.aborted) {
      return;
    }
    dwell = true;
    for (const id of ids) {
      if (enabled(id, "autoDwellTracking")) {
        emit(id, "auto_long_site_dwell", {});
      }
    }
  };
  const update = function update() {
    const now = Date.now();
    const visible = !doc.hidden && !left;
    if (activeSince !== undefined) {
      activeTime += Math.max(0, now - activeSince);
    }
    if (visibleSince !== undefined) {
      visibleTime += Math.max(0, now - visibleSince);
    }
    visibleSince = visible ? now : undefined;
    activeSince = visible && focused ? now : undefined;
    win.clearTimeout(timer);
    if (!dwell && visible) {
      timer = win.setTimeout(onDwell, Math.max(0, 10_000 - visibleTime));
    }
  };
  const stopFramePoll = () => {
    win.clearInterval(frameTimer);
    frameTimer = undefined;
  };
  const frameActive = () => doc.activeElement?.tagName === "IFRAME";
  const refreshFrame = () => {
    if (left || !frameActive()) {
      stopFramePoll();
    } else if (frameTimer === undefined) {
      frameTimer = win.setInterval(() => {
        focused = hasFocus();
        if (!frameActive()) {
          stopFramePoll();
        }
        update();
      }, 1000);
    }
  };
  const focus = () => {
    win.clearTimeout(blurTimer);
    focused = true;
    refreshFrame();
    update();
  };
  const blur = () => {
    win.clearTimeout(blurTimer);
    // Browsers update activeElement after blur when focus enters an iframe.
    blurTimer = win.setTimeout(() => {
      focused = frameActive() && hasFocus();
      refreshFrame();
      update();
    }, 0);
  };
  const leave = function leave(hidden: boolean) {
    if (leaves >= 10 || (hidden && hiddenLeaves >= 3)) {
      return;
    }
    let sent = false;
    for (const id of ids) {
      if (
        enabled(id, "autoDwellTracking") &&
        activeTime - (reported.get(id) ?? 0) >=
          (activeTime < 10_000 ? 1000 : 5000)
      ) {
        emit(id, "auto_page_leave", {});
        sent = true;
      }
    }
    if (sent) {
      leaves += 1;
      if (hidden) {
        hiddenLeaves += 1;
      }
    }
  };
  const register = function register(id: string) {
    if (ids.size === 0) {
      doc.addEventListener("click", click, {
        capture: true,
        passive: true,
        signal,
      });
      doc.addEventListener(
        "visibilitychange",
        () => {
          update();
          if (doc.hidden) {
            leave(true);
          }
        },
        options
      );
      win.addEventListener(
        "pagehide",
        () => {
          win.clearTimeout(blurTimer);
          stopFramePoll();
          left = true;
          update();
          leave(false);
        },
        options
      );
      win.addEventListener(
        "pageshow",
        () => {
          win.clearTimeout(blurTimer);
          left = false;
          if (topLevel) {
            focused = hasFocus();
            refreshFrame();
          }
          update();
        },
        options
      );
      if (topLevel) {
        focused = hasFocus();
        win.addEventListener("focus", focus, options);
        win.addEventListener("blur", blur, options);
        refreshFrame();
      }
      signal.addEventListener(
        "abort",
        () => {
          win.clearTimeout(timer);
          win.clearTimeout(blurTimer);
          stopFramePoll();
        },
        {
          once: true,
        }
      );
      update();
    }
    const first = ids.size === 0;
    ids.add(id);
    if (first && layer) {
      watchLayer(
        win,
        signal,
        (name, data) => {
          for (const pixel of ids) {
            if (enabled(pixel, "dataLayerTracking")) {
              emit(pixel, name, data);
            }
          }
        },
        past
      );
    }
  };
  const engagement = function engagement(id: string) {
    if (!enabled(id, "autoDwellTracking")) {
      return {};
    }
    const elapsed =
      activeTime +
      (activeSince === undefined ? 0 : Math.max(0, Date.now() - activeSince));
    reported.set(id, elapsed);
    return { tw_engaged_ms: elapsed };
  };
  const disable = function disable(id: string, setting: XSetting) {
    const settings = disabled.get(id) ?? new Set<XSetting>();
    settings.add(setting);
    disabled.set(id, settings);
  };
  const canMatch = (id: string) =>
    ids.has(id) &&
    !excludedMatchingIds.has(id.toLowerCase()) &&
    enabled(id, "autoAdvancedMatching") &&
    (matchingAllowed.has(id) || !restrictedLocale(win.navigator.language));
  const configure = (id: string, setting: XSetting, value: string) => {
    if (value === "false") {
      disable(id, setting);
    } else if (value === "true" && setting === "autoAdvancedMatching") {
      matchingAllowed.add(id);
    }
  };
  const canReport = (id: string) => ids.has(id) && enabled(id, "autoConfig");
  return {
    canMatch,
    canReport,
    configure,
    disable,
    engagement,
    register,
    subscribe,
  };
};
