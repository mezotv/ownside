import { later } from "@ownside/core/client";
import { throttle } from "@ownside/replay/patch";

import { guarded, inspect, isMethod, member } from "./items.js";
import type { Item } from "./items.js";
import type { Sink } from "./sink.js";

const integrationDelay = 1000;
const integrationAttempts = 30;

/** Record the size of the visible area. */
export const observeViewport = (sink: Sink, signal: AbortSignal) => {
  let cancel: (() => void) | undefined;
  const report = () => {
    const { clientHeight, clientWidth } = document.documentElement;
    sink.add("browser.ViewportResizeEvent", () => ({
      height:
        window.visualViewport?.height ?? window.innerHeight ?? clientHeight,
      width: window.visualViewport?.width ?? window.innerWidth ?? clientWidth,
    }));
  };
  report();
  window.addEventListener(
    "resize",
    () => {
      cancel?.();
      cancel = later(signal, 200, report);
    },
    { capture: true, passive: true, signal }
  );
};

/** Record the page title and its changes. */
export const observeTitle = (sink: Sink, signal: AbortSignal) => {
  let { title } = document;
  const report = () => sink.add("core.PageTitleChange", () => ({ title }));
  report();
  const head = document.querySelector("head");
  if (!head) {
    return;
  }
  const { call, cancel } = throttle(() => {
    if (document.title !== title) {
      ({ title } = document);
      report();
    }
  }, 500);
  const observer = new MutationObserver(() => call());
  observer.observe(head, { childList: true, subtree: true });
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      cancel();
    },
    { once: true }
  );
};

const callWidget = (widget: Item, args: Item[]) =>
  guarded(() => {
    if (!isMethod(widget)) {
      return false;
    }
    // SAFETY: Both widgets take a command, an event name and a callback.
    const run = widget as (...values: Item[]) => void;
    run(...args);
    return true;
  }) ?? false;
const poll = (
  name: string,
  signal: AbortSignal,
  register: (widget: Item) => void
) => {
  let attempts = 0;
  const check = () => {
    const widget = member(inspect(window), name);
    if (isMethod(widget)) {
      register(widget);
    } else if (attempts < integrationAttempts) {
      attempts += 1;
      later(signal, integrationDelay, check);
    }
  };
  check();
};
/** Widgets whose opening is recorded. Each is registered once per page. */
export const createIntegrations = (sink: Sink) => {
  const onOpen = () => sink.add("ZendeskShow", () => ({}));
  const state = { intercom: false, zendesk: false };
  return {
    start(signal: AbortSignal) {
      if (!state.intercom) {
        poll("Intercom", signal, (widget) => {
          state.intercom = true;
          callWidget(widget, [
            "onShow",
            () => sink.add("IntercomShow", () => ({})),
          ]);
        });
      }
      if (!state.zendesk) {
        poll("zE", signal, (widget) => {
          state.zendesk = ["webWidget:on", "messenger:on"].some((command) =>
            callWidget(widget, [command, "open", onOpen])
          );
        });
      }
    },
  };
};
export type Integrations = ReturnType<typeof createIntegrations>;
