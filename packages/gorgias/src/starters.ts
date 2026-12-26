import { every, later } from "@ownside/core/client";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { button } from "./controls.js";
import {
  answeredRecently,
  appearanceTime,
  hasDialog,
  isInputPaused,
  offersInput,
  offersStarters,
  pauseInput,
  pauses,
} from "./offers.js";
import { pageContext } from "./shop-page.js";
import {
  beside,
  loadStarters,
  pickedMetadata,
  trackStarters,
} from "./starter-data.js";
import type { Starter } from "./starter-data.js";
import type { StoreData } from "./store-data.js";

const checkTime = 1000;
const wordTime = 200;

export interface Ways {
  /** Open the chat and send this as the visitor. */
  onAsk: (text: string, metadata: Fields) => void;
  /** The page has another form of the chat, or campaigns beside the launcher. */
  isBlocked: () => boolean;
}
/** Suggestions beside the closed chat. */
export interface Starters {
  /** Look again at the page and at what may be shown. */
  check: () => void;
  /** The visitor pressed the launcher. Returns true when that closed something. */
  close: () => boolean;
  enable: () => void;
  /** Replace the page's own CSS for this part. */
  style: (css: string) => void;
}

/** CSS that page code gives to the suggestions. */
export const createPageStyle = (current: () => App) => {
  let sheet: CSSStyleSheet | undefined;
  return (css: string) => {
    sheet ??= new CSSStyleSheet();
    sheet.replaceSync(css);
    const { root } = current().chat.host;
    if (!root.adoptedStyleSheets.includes(sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
  };
};

interface InputHandlers {
  onClose: () => void;
  onSend: (text: string) => void;
}
/** An input that takes the place of the launcher. */
const createInput = (
  current: () => App,
  signal: AbortSignal,
  { onClose, onSend }: InputHandlers
) => {
  const { texts } = current();
  const words = (
    texts.portal("needHelp") || texts.portal("needMoreHelp")
  ).split(" ");
  const hint = element("span", { "aria-hidden": "true", class: "hint" });
  const input = element("textarea", {
    "aria-label": "Type your message here",
    placeholder: " ",
    rows: 1,
  });
  const submit = iconButton("send", "Send message");
  const dismiss = iconButton("close", "Close gorgias live chat", "icon end");
  submit.hidden = true;
  const node = element(
    "section",
    { "aria-label": "Quick message input", class: "ask surface enter" },
    element(
      "div",
      { "aria-label": "Message composition", role: "group" },
      hint,
      input,
      submit
    ),
    dismiss
  );
  const send = () => {
    const text = input.value.trim();
    if (text) {
      input.value = "";
      onSend(text);
    }
  };
  input.addEventListener("input", () => {
    submit.hidden = input.value === "";
    hint.hidden = input.value !== "";
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      send();
    }
  });
  submit.addEventListener("click", send);
  dismiss.addEventListener("click", onClose);
  const write = (count: number) => {
    hint.textContent = words.slice(0, count).join(" ");
    if (count < words.length) {
      later(signal, wordTime, () => write(count + 1));
    }
  };
  write(1);
  return {
    node,
    setClosing: (label: string) => dismiss.setAttribute("aria-label", label),
  };
};

/** Suggest questions, and offer an input, beside the closed chat. */
export const createStarters = (
  current: () => App,
  store: StoreData,
  signal: AbortSignal,
  { isBlocked, onAsk }: Ways
): Starters => {
  let address = "";
  let starters: Starter[] = [];
  let ready = false;
  let closed = false;
  let online = false;
  let node: Element | undefined;
  let drawn = "";
  let input: ReturnType<typeof createInput> | undefined;
  let cancelDelay: (() => void) | undefined;

  const remove = () => {
    node?.remove();
    node = undefined;
    drawn = "";
  };
  const finish = () => {
    closed = true;
    remove();
  };
  const close = () => {
    if (!node) {
      return false;
    }
    finish();
    input?.setClosing("Close gorgias live chat");
    current().events.emit("conversation-starter:closed");
    return true;
  };
  const isFree = () => {
    const app = current();
    return !app.chat.isOpen && !isBlocked() && !answeredRecently(app);
  };
  const ask = async (starter: Starter) => {
    const metadata = await pickedMetadata(current(), store, starter);
    if (signal.aborted) {
      return;
    }
    finish();
    pauseInput(current(), pauses.used);
    onAsk(starter.text, metadata);
  };
  const drawInput = () => {
    const app = current();
    const isWanted =
      app.offered &&
      offersInput(app) &&
      isFree() &&
      !isInputPaused() &&
      !hasDialog();
    if (isWanted && !input) {
      input = createInput(current, signal, {
        onClose() {
          if (!close()) {
            pauseInput(current(), pauses.dismissed);
            drawInput();
          }
        },
        onSend(text) {
          pauseInput(current(), pauses.used);
          remove();
          drawInput();
          onAsk(
            text,
            compact({
              askAnythingInputLocation: beside,
              floatingChatInputId: current().account.agent.floatingInputId,
              pageContext: pageContext(),
            })
          );
          current().track("message-sent-by-shopper");
        },
      });
      app.chat.host.root.append(input.node);
    } else if (!isWanted && input) {
      input.node.remove();
      input = undefined;
    }
    app.chat.host.element.toggleAttribute("data-asks", isWanted);
  };
  const drawStarters = () => {
    const app = current();
    if (
      closed ||
      !ready ||
      starters.length === 0 ||
      !app.offered ||
      !offersStarters(app) ||
      !isFree()
    ) {
      remove();
      return;
    }
    const state = JSON.stringify(starters);
    if (state === drawn) {
      return;
    }
    node?.remove();
    drawn = state;
    node = element(
      "section",
      {
        "aria-label": "Gorgias live chat conversation starters",
        class: "starters enter",
        role: "group",
      },
      ...starters.map((starter) =>
        button(
          starter.text,
          "entry conversation-starter-button gorgias-chat-conversation-starter-button",
          () => {
            void ask(starter);
          }
        )
      )
    );
    app.chat.host.root.append(node);
    trackStarters(
      app,
      starters.map((starter) => ({ ...starter })),
      beside
    );
  };
  const draw = () => {
    drawInput();
    drawStarters();
    input?.setClosing(
      node ? "Close conversation starters" : "Close gorgias live chat"
    );
  };
  const load = async () => {
    const app = current();
    starters = [];
    ready = false;
    cancelDelay?.();
    if (!app.account.startersUrl || !offersStarters(app)) {
      return;
    }
    try {
      starters = await loadStarters(app);
    } catch {
      return;
    }
    if (starters.length > 0) {
      cancelDelay = later(signal, appearanceTime(app), () => {
        ready = true;
        draw();
      });
    }
  };
  const check = () => {
    const { availability, events } = current();
    if (online && !availability.online && !closed && starters.length > 0) {
      finish();
      events.emit("conversation-starter:closed");
    }
    ({ online } = availability);
    if (address !== window.location.href) {
      address = window.location.href;
      void load();
    }
    draw();
  };
  every(signal, checkTime, check);
  signal.addEventListener("abort", remove, { once: true });
  return {
    check,
    close,
    enable() {
      current().settings.starters = true;
      closed = false;
      address = "";
      check();
    },
    style: createPageStyle(current),
  };
};
