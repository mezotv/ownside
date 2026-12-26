import { every, later } from "@ownside/core/client";

import { loaderTheme, resolveMode } from "./loader-theme.js";
import type { LoaderTheme, Mode } from "./loader-theme.js";
import {
  addLoaderStyle,
  containedClass,
  errorClass,
  loaderView,
  stepCount,
} from "./loader-view.js";
import { holdPosition } from "./positioning.js";
import type { Cover } from "./presentation.js";
import { patience } from "./protocol.js";
import type { SchedulerStyle } from "./scheduler-style.js";

const stepTime = 3000;
const padding = 16;
const smallestMessage = 280;

export type ErrorKind = "receipt" | "timeout";
const messages: Record<ErrorKind, [title: string, text: string]> = {
  receipt: [
    "We couldn't open scheduling",
    "Your details have been received. You can close this window.",
  ],
  timeout: [
    "This is taking longer than expected",
    "You can close this window.",
  ],
};

/** The state of a loading screen for reports. */
export interface LoaderFacts {
  containerHeight?: number | undefined;
  displayMode: string;
  error?: { isUpgraded: boolean; kind: ErrorKind; shownAt: number } | undefined;
  font?: string | undefined;
  /** How many screens the visitor sees. */
  mounted: number;
}
export interface LoaderEvents {
  dismissed: (reason: string, facts: LoaderFacts) => void;
  timedOut: (elapsed: number, facts: LoaderFacts) => void;
}
interface LoaderOptions {
  /** False prepares a screen that appears only if it has to show a message. */
  isShown: boolean;
  mode?: Mode;
  target?: HTMLElement | undefined;
}
type LeaseState = "active" | "dismissed" | "failed" | "released" | "superseded";
interface Lease {
  events: LoaderEvents | undefined;
  startedAt: number;
  state: LeaseState;
}

const screens = (
  lifetime: AbortSignal,
  style: SchedulerStyle,
  hasFonts: boolean
) => {
  const open = new Map<HTMLElement, Screen>();
  let sheet: HTMLStyleElement | undefined;
  const countVisible = () =>
    [...open.keys()].filter(({ style: { display } }) => display !== "none")
      .length;
  const fonts = new Map<string, string>();

  const loadFont = (font: string | undefined) => {
    if (!font || !hasFonts || fonts.has(font)) {
      return;
    }
    fonts.set(font, "pending");
    const link = document.createElement("link");
    const family = encodeURIComponent(font).replaceAll("%20", "+");
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${family}:wght@300;400;500;600;700&display=swap`;
    for (const [event, state] of [
      ["load", "loaded"],
      ["error", "failed"],
    ] as const) {
      link.addEventListener(event, () => fonts.set(font, state), {
        signal: lifetime,
      });
    }
    lifetime.addEventListener("abort", () => link.remove(), { once: true });
    document.head.append(link);
  };

  const createScreen = (target: HTMLElement | undefined) => {
    const closed = new AbortController();
    const view = loaderView();
    const { root } = view;
    const leases = new Set<Lease>();
    const invalid = new Set<() => void>();
    const moved = new Set<() => void>();
    let progress = new AbortController();
    let mode: Mode | undefined;
    let theme: LoaderTheme;
    let error: LoaderFacts["error"];
    let containerHeight: number | undefined;
    let layout = target ? "inline" : "fullscreen";

    const facts = (): LoaderFacts => ({
      containerHeight,
      displayMode: root.style.display === "none" ? "hidden_loader" : layout,
      error,
      font:
        error &&
        (theme.font ? (fonts.get(theme.font) ?? "skipped") : "skipped"),
      mounted: countVisible(),
    });
    const paint = () => {
      theme = loaderTheme(
        style.colors,
        style.logo,
        mode ?? resolveMode("auto")
      );
      for (const [name, value] of Object.entries(theme.properties)) {
        root.style.setProperty(name, value);
      }
      view.setLogo(theme.logo);
      if (error) {
        loadFont(theme.font);
      }
    };
    const invalidate = () => {
      const tasks = [...invalid];
      invalid.clear();
      for (const task of tasks) {
        task();
      }
    };
    const remove = () => {
      closed.abort();
      progress.abort();
      root.remove();
      error = undefined;
      layout = layout === "inline" ? layout : "fullscreen";
      open.delete(root);
      if (open.size === 0) {
        sheet?.remove();
        sheet = undefined;
      }
    };
    const dismiss = (reason: string) => {
      const current = facts();
      const waiting = [...leases].filter(({ state }) => state !== "released");
      for (const lease of waiting) {
        lease.state = "dismissed";
      }
      invalidate();
      remove();
      for (const { events } of waiting) {
        events?.dismissed(reason, current);
      }
    };
    /** A message that does not fit into its place covers the page. */
    const place = () => {
      if (!target || layout === "fallback_from_inline") {
        return;
      }
      containerHeight = Math.round(target.getBoundingClientRect().height);
      const needed = Math.max(
        smallestMessage,
        view.card.scrollHeight + padding * 2
      );
      if (containerHeight < needed) {
        layout = "fallback_from_inline";
        root.classList.remove(containedClass);
        document.body.append(root);
      }
    };
    /** The place can become smaller while the message is open. */
    const watchPlace = () => {
      if (!target || layout !== "inline") {
        return;
      }
      const signal = AbortSignal.any([closed.signal, progress.signal]);
      const sizes = new ResizeObserver(() => {
        requestAnimationFrame(() => {
          const before = `${layout}:${containerHeight}`;
          if (!signal.aborted) {
            place();
          }
          if (`${layout}:${containerHeight}` !== before) {
            for (const listener of moved) {
              listener();
            }
          }
          if (layout !== "inline") {
            sizes.disconnect();
          }
        });
      });
      sizes.observe(view.card);
      sizes.observe(target);
      signal.addEventListener("abort", () => sizes.disconnect(), {
        once: true,
      });
    };
    /** Show a message. Returns false if it is shown already. */
    const fail = (kind: ErrorKind) => {
      if (error?.kind === kind) {
        return false;
      }
      progress.abort();
      root.style.display = "";
      root.classList.add(errorClass);
      view.write(...messages[kind]);
      if (error) {
        error.isUpgraded ||= kind === "receipt";
        error.kind = kind;
        return true;
      }
      progress = new AbortController();
      error = { isUpgraded: false, kind, shownAt: Date.now() };
      loadFont(theme.font);
      place();
      watchPlace();
      view.button.focus();
      return true;
    };
    const run = () => {
      progress = new AbortController();
      const signal = AbortSignal.any([closed.signal, progress.signal]);
      let done = 0;
      view.showProgress(done);
      const stop = every(signal, stepTime, () => {
        done += 1;
        view.showProgress(done);
        if (done === stepCount) {
          stop();
        }
      });
      later(signal, patience, () => {
        fail("timeout");
        for (const { events, startedAt, state } of leases) {
          if (state === "active") {
            events?.timedOut(Date.now() - startedAt, facts());
          }
        }
      });
    };
    view.button.addEventListener("click", () => dismiss("close_button"), {
      signal: closed.signal,
    });
    const screen = {
      dismiss,
      facts,
      fail,
      get hasError() {
        return error !== undefined;
      },
      invalid,
      invalidate,
      get isLeased() {
        return [...leases].some(({ state }) => state === "active");
      },
      leases,
      moved,
      paint,
      remove,
      /** Use the screen for another submission. */
      renew(isShown: boolean, nextMode: Mode | undefined) {
        mode = nextMode;
        if (error) {
          error = undefined;
          root.classList.remove(errorClass);
          for (const lease of leases) {
            lease.state = lease.state === "active" ? "superseded" : lease.state;
          }
          invalidate();
          run();
        } else if (!root.isConnected) {
          (target ?? document.body).append(root);
          run();
        }
        const isNeeded =
          isShown || (this.isLeased && root.style.display === "");
        root.style.display = isNeeded ? "" : "none";
        if (target && isNeeded) {
          root.classList.add(containedClass);
          holdPosition(target, closed.signal);
        }
        paint();
      },
      root,
      target,
    };
    return screen;
  };
  type Screen = ReturnType<typeof createScreen>;

  document.addEventListener(
    "keydown",
    ({ key }) => {
      const failed = [...open.values()].filter(({ hasError }) => hasError);
      const focused = failed.find(({ root }) =>
        root.contains(document.activeElement)
      );
      if (key === "Escape") {
        (focused ?? (failed.length === 1 ? failed[0] : undefined))?.dismiss(
          "escape"
        );
      }
    },
    { signal: lifetime }
  );
  lifetime.addEventListener(
    "abort",
    () => {
      for (const screen of open.values()) {
        screen.remove();
      }
    },
    { once: true }
  );
  return {
    get count() {
      return countVisible();
    },
    obtain(target: HTMLElement | undefined) {
      const known = [...open.values()].find(
        (screen) => screen.target === target
      );
      if (known) {
        return known;
      }
      sheet ??= addLoaderStyle();
      const screen = createScreen(target);
      open.set(screen.root, screen);
      return screen;
    },
    repaint() {
      for (const screen of open.values()) {
        screen.paint();
      }
    },
  };
};

/** Show loading screens. Submissions that wait at the same time share one. */
export const loaderManager = (
  lifetime: AbortSignal,
  style: SchedulerStyle,
  hasFonts: boolean
) => {
  const all = screens(lifetime, style, hasFonts);
  return {
    get count() {
      return all.count;
    },
    open({ isShown, mode, target }: LoaderOptions) {
      const place = target instanceof HTMLIFrameElement ? undefined : target;
      const screen = all.obtain(place);
      const lease: Lease = {
        events: undefined,
        startedAt: Date.now(),
        state: "active",
      };
      screen.renew(isShown, mode);
      screen.leases.add(lease);
      const isActive = () => lease.state === "active";
      /** Stop using the screen. The last submission to leave removes it. */
      const release = () => {
        const { hasError } = screen;
        const wasActive = isActive();
        if (wasActive) {
          lease.state = "released";
        }
        const isLast = wasActive && !screen.isLeased;
        const wasRemoved = isLast && screen.root.isConnected;
        if (isLast) {
          screen.remove();
        }
        return { wasRemoved, wasShowingError: hasError };
      };
      let isRevealed = false;
      const cover: Cover = {
        isCurrent: () =>
          isRevealed || lease.state === "active" || lease.state === "released",
        isVisible: () =>
          screen.root.isConnected && screen.root.style.display !== "none",
        lift() {
          isRevealed = true;
          return release();
        },
        onInvalid(signal, task) {
          if (isRevealed || signal.aborted) {
            return;
          }
          const notify = () => {
            if (!isRevealed && !signal.aborted) {
              task();
            }
          };
          screen.invalid.add(notify);
          signal.addEventListener(
            "abort",
            () => screen.invalid.delete(notify),
            {
              once: true,
            }
          );
        },
        refuse() {
          if (!screen.hasError) {
            release();
          }
        },
      };
      return {
        cover,
        facts: screen.facts,
        /** Show a message in place of the progress. Returns whether it is visible. */
        fail(kind: ErrorKind) {
          if (!isActive() || !screen.root.isConnected) {
            return false;
          }
          lease.state = "failed";
          return !screen.isLeased && screen.fail(kind);
        },
        get hasError() {
          return isActive() && screen.hasError;
        },
        /** The page itself removed the screen. */
        get isLost() {
          return isActive() && !screen.root.isConnected;
        },
        /** Whether the visitor sees a message, whichever submission caused it. */
        get isShowingError() {
          return screen.hasError && screen.root.isConnected;
        },
        listen(events: LoaderEvents) {
          lease.events = events;
        },
        /** Follow changes of the screen's place. */
        onMoved(signal: AbortSignal, task: () => void) {
          screen.moved.add(task);
          signal.addEventListener("abort", () => screen.moved.delete(task), {
            once: true,
          });
        },
        release,
        root: screen.root,
        /** Leave the message open and stop using the screen. */
        settle() {
          if (isActive()) {
            lease.state = "failed";
          }
        },
        get state() {
          return lease.state;
        },
      };
    },
    repaint: all.repaint,
  };
};
export type LoaderManager = ReturnType<typeof loaderManager>;
export type LoaderLease = ReturnType<LoaderManager["open"]>;
