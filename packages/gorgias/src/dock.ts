import { every, later } from "@ownside/core/client";
import { element, iconButton } from "@ownside/widget/dom";

import { paths } from "./app.js";
import type { App } from "./app.js";
import { button } from "./controls.js";
import { hasTouch, isNarrow } from "./features.js";
import { offersOrders } from "./home-view.js";
import {
  answeredRecently,
  offersInput,
  offersStarters,
  pauses,
} from "./offers.js";
import { say } from "./sending.js";
import { loadStarters } from "./starter-data.js";
import type { Starter } from "./starter-data.js";
import { keys } from "./storage.js";

const checkTime = 1000;
const minute = 60_000;
const phraseTime = 3000;
/** Page code that waits for the chat gets its handlers in place first. */
const patience = 300;
/** Scrolling this long hides the input. Resting this long brings it back. */
const scrolling = { rest: 1000, start: 500 };
const flipping = "chat-client-ui-footer-chat-conversation-flipping-enabled";

interface Handlers {
  isCampaignShown: () => boolean;
  /** Put the campaigns beside the bar on the sheet. Returns false without an answer. */
  joinCampaigns: () => boolean;
  dismissCampaigns: () => void;
  /** The visitor wrote something, which answers the campaigns on the sheet. */
  noteAnswer: () => void;
  onCart: () => void;
  onOrders: () => void;
  /** The sheet became the ordinary chat. */
  onRegular: () => void;
  offersCart: () => boolean;
}

/** On narrow screens the chat can be a bar at the bottom that opens as a sheet. */
export const createDock = (
  current: () => App,
  signal: AbortSignal,
  handlers: Handlers
) => {
  let active = false;
  let sheet = false;
  let fallback = false;
  let interacted = false;
  let displayed = false;
  let focused = false;
  let minimized = false;
  let kept = false;
  let address = "";
  let starters: Starter[] = [];
  let phrase = 0;
  let drawnMenu = "";

  const input = element("input", { enterkeyhint: "send", type: "text" });
  const submit = iconButton("send", "Send question");
  const unread = element("span", {
    "aria-hidden": "true",
    class: "badge",
    hidden: true,
  });
  const form = element("form", { class: "surface" }, input, submit);
  const small = iconButton("chat", "Expand chat", "small");
  small.append(unread);
  const menu = element("div", {
    "aria-label": "Suggested questions",
    class: "menu",
    role: "group",
  });
  const node = element(
    "section",
    { "aria-label": "Gorgias Mobile Docked Chat", class: "dock" },
    menu,
    form,
    small
  );
  const expand = element(
    "button",
    { "aria-label": "Expand AI chat", class: "icon", type: "button" },
    "\u2922"
  );
  expand.hidden = true;

  const isWanted = () => {
    const { account, settings } = current();
    if (!isNarrow() || !hasTouch()) {
      return false;
    }
    return settings.layout === undefined
      ? account.flag("chat-client-ui-footer-chat-enabled") &&
          account.decoration.mobileStyle === "docked"
      : settings.layout === "docked";
  };
  const isLive = () => !current().conversation.isEmpty;
  const suggested = () => {
    const app = current();
    return answeredRecently(app) ||
      Date.now() < (Date.parse(app.storage.get(keys.startersLater) ?? "") || 0)
      ? []
      : starters;
  };
  const postpone = (name: string, time: number) =>
    current().storage.set(name, new Date(Date.now() + time).toISOString());

  const mark = () => {
    const { chat, refresh } = current();
    chat.host.element.toggleAttribute("data-docked", sheet);
    expand.hidden = !sheet;
    expand.nextElementSibling?.parentElement
      ?.querySelector(":scope>.icon:last-child")
      ?.setAttribute("aria-label", sheet ? "Close AI chat" : "Close");
    refresh();
  };
  const openSheet = () => {
    const { chat } = current();
    if (!chat.isOpen) {
      sheet = true;
      minimized = false;
      mark();
      chat.open(true);
    }
  };
  const toRegular = () => {
    if (sheet) {
      sheet = false;
      mark();
      handlers.onRegular();
    }
  };
  const openConversation = () => {
    const app = current();
    if (app.path !== paths.chat) {
      app.replace(paths.chat);
    }
    openSheet();
  };
  const openRegular = () => {
    const app = current();
    if (app.path !== paths.chat) {
      app.replace(paths.chat);
    }
    if (sheet) {
      toRegular();
    } else {
      app.chat.open(true);
    }
  };
  const send = (text: string) => {
    const words = text.trim();
    if (!words) {
      return;
    }
    const app = current();
    interacted = true;
    input.value = "";
    if (handlers.isCampaignShown()) {
      handlers.joinCampaigns();
    }
    handlers.noteAnswer();
    openConversation();
    say(app, { html: words, text: words });
    app.track("message-sent-by-shopper", {
      metadata: { chat_layout: "docked" },
    });
  };
  const collapse = () => {
    postpone(keys.startersLater, minute);
    postpone(keys.askLater, pauses.dismissed);
    input.blur();
  };

  const drawMenu = () => {
    const app = current();
    if (!focused) {
      drawnMenu = "";
      menu.replaceChildren();
      return;
    }
    const questions = suggested()
      .map(({ text }) => text)
      .toSorted((one, other) => one.length - other.length);
    const hasCart = handlers.offersCart();
    const hasOrders = offersOrders(app);
    const state = JSON.stringify([questions, hasCart, hasOrders]);
    if (state === drawnMenu) {
      return;
    }
    drawnMenu = state;
    const isListed = questions.length > 0 || offersInput(app);
    menu.replaceChildren(
      ...questions.map((text) =>
        button(text, "entry", () => {
          postpone(keys.startersLater, minute);
          send(text);
        })
      ),
      element(
        "div",
        { class: "row" },
        ...(isListed
          ? [button("Collapse suggestions", "entry", collapse)]
          : []),
        ...(hasCart ? [button("Open cart", "entry", handlers.onCart)] : []),
        ...(hasOrders
          ? [button("Open account", "entry", handlers.onOrders)]
          : [])
      )
    );
  };
  const draw = () => {
    const app = current();
    const { chat, conversation, texts } = app;
    const isShown = active && app.offered && !chat.isOpen;
    node.hidden = !isShown;
    chat.host.element.toggleAttribute("data-bar", active);
    if (!isShown) {
      return;
    }
    const phrases = suggested();
    const hint = texts.app("inputInitialPlaceholder");
    input.setAttribute("aria-label", hint);
    input.placeholder = focused
      ? hint
      : (phrases[phrase % Math.max(1, phrases.length)]?.text ?? hint);
    submit.disabled = input.value === "";
    form.hidden = minimized;
    small.hidden = !minimized;
    unread.hidden = conversation.unread === 0;
    unread.textContent = String(conversation.unread);
    drawMenu();
  };
  const load = async () => {
    const app = current();
    starters = [];
    if (app.account.startersUrl && offersStarters(app)) {
      try {
        starters = await loadStarters(app);
      } catch {
        starters = [];
      }
    }
    draw();
  };
  /** An agent takes over in the ordinary chat, once the visitor took part. */
  const checkFallback = () => {
    const app = current();
    const { account, assistant } = app;
    if (
      active &&
      !fallback &&
      interacted &&
      account.flag(flipping) &&
      assistant.isHandedOver &&
      (!account.preferences.emailCapture ||
        account.preferences.emailEnforcement === "optional" ||
        app.email)
    ) {
      fallback = true;
      openRegular();
    }
  };
  const check = () => {
    active = isWanted();
    if (!active) {
      toRegular();
    }
    if (active && !displayed) {
      displayed = true;
      later(signal, patience, () =>
        current().track("docked-chat-displayed", {
          chat_version: "redesign",
          metadata: { chat_layout: "docked" },
        })
      );
    }
    if (active && address !== window.location.href) {
      address = window.location.href;
      void load();
    }
    checkFallback();
    draw();
  };

  const wake = () => {
    minimized = false;
    kept = false;
    draw();
  };
  let last = window.scrollY;
  let starting: ReturnType<typeof setTimeout> | undefined;
  let resting: ReturnType<typeof setTimeout> | undefined;
  const isIdle = () =>
    active && !current().chat.isOpen && !focused && !input.value && !kept;
  window.addEventListener(
    "scroll",
    () => {
      const top = window.scrollY;
      const before = last;
      last = top;
      if (top === before || !isIdle()) {
        return;
      }
      clearTimeout(resting);
      if (top < before) {
        clearTimeout(starting);
        starting = undefined;
        wake();
        return;
      }
      starting ??= setTimeout(() => {
        minimized = isIdle();
        draw();
      }, scrolling.start);
      resting = setTimeout(() => {
        clearTimeout(starting);
        starting = undefined;
        if (isIdle()) {
          wake();
        }
      }, scrolling.rest);
    },
    { passive: true, signal }
  );
  small.addEventListener("click", () => {
    interacted = true;
    wake();
    if (fallback) {
      openRegular();
    } else if (isLive()) {
      openConversation();
    } else {
      input.focus();
    }
  });
  input.addEventListener("focus", () => {
    focused = true;
    interacted = true;
    void current().session.connect();
    if (fallback) {
      openRegular();
    } else if (
      !(handlers.isCampaignShown() && handlers.joinCampaigns()) &&
      isLive()
    ) {
      openConversation();
    }
    draw();
  });
  node.addEventListener("focusout", ({ relatedTarget }) => {
    if (!(relatedTarget instanceof Node && node.contains(relatedTarget))) {
      focused = false;
      draw();
    }
  });
  // Keep the input focused while the visitor presses something in the menu.
  menu.addEventListener("pointerdown", (event) => event.preventDefault());
  input.addEventListener("input", draw);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    send(input.value);
  });
  submit.addEventListener("click", () => send(input.value));
  expand.addEventListener("click", openRegular);
  document.addEventListener(
    "click",
    (event) => {
      const { chat } = current();
      if (sheet && !event.composedPath().includes(chat.host.element)) {
        handlers.dismissCampaigns();
        chat.close();
      }
    },
    { capture: true, signal }
  );
  every(signal, checkTime, check);
  every(signal, phraseTime, () => {
    phrase += 1;
    draw();
  });
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(starting);
      clearTimeout(resting);
      node.remove();
    },
    { once: true }
  );
  return {
    /** Put the bar and the button that enlarges the sheet into the page. */
    attach() {
      const { chat } = current();
      chat.host.root.append(node);
      chat.addHeaderTool(expand);
    },
    check,
    /** The page has the bar in place of the launcher. */
    get isActive() {
      return active;
    },
    /** The open panel is the sheet of the bar, not the ordinary chat. */
    get isSheet() {
      return sheet;
    },
    /** Steps of the visitor belong to the docked chat. */
    get isWanted() {
      return active && !fallback;
    },
    onClosed() {
      sheet = false;
      mark();
      draw();
    },
    openRegular,
    openSheet,
    /** Only the latest exchange is on the sheet. */
    get showsLatest() {
      return sheet && current().account.flag(flipping);
    },
  };
};
export type Dock = ReturnType<typeof createDock>;
