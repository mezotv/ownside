import { element } from "@ownside/widget/dom";

import { createComposer } from "./composer-view.js";
import { dialogOf } from "./dialogs-view.js";
import { renderFooter, renderRestart } from "./footer-view.js";
import { icon } from "./icons.js";
import { screenOf } from "./screens-view.js";
import { createSettings } from "./settings-view.js";
import { createSheets } from "./sheet-view.js";
import { activeAgent, hasDraft, senderName } from "./state.js";
import type { Notice } from "./state.js";
import { createThread } from "./thread-view.js";
import { createToast } from "./toast-view.js";
import {
  action,
  avatar,
  createSlot,
  setAttribute,
  setText,
  status,
} from "./ui.js";
import type { Ui } from "./ui.js";
import { createCallMenu } from "./voice-menu.js";
import { isInCall } from "./voice-state.js";
import {
  createCallOver,
  createCallWarning,
  createMutedBanner,
} from "./voice-view.js";

const hasFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes("Files") === true;
const problemOf = (state: Ui["engine"]["state"]): Notice | undefined => {
  if (state.endBlocked) {
    return { key: "END_LIVE_CHAT_WITH_NETWORK_DISRUPTION_MESSAGE" };
  }
  return state.offline ? { key: "NETWORK_OFFLINE" } : state.error;
};

/** The chat window: its header, the messages, the field below them and the dialogs. */
export const createChat = (ui: Ui) => {
  const { engine, root, scope, text, tooltip } = ui;
  const { context, state } = engine;
  const { isInline } = engine;
  const thanks = status();
  const title = element("h1", { class: "title" });
  const face = element("span", { class: "face" });
  const showFace = createSlot(face);
  const settings = createSettings(ui);
  const composer = createComposer(ui);
  const sheets = createSheets(ui, () => composer.focus());
  const settingsButton = tooltip.watch(
    action({
      className: "round",
      icon: "menu",
      label: text("SETTINGS"),
      onClick() {
        if (isInCall(state.voice)) {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          menu.toggle();
        } else {
          settings.open();
        }
      },
    })
  );
  const menu = createCallMenu(ui, settingsButton);
  const minimize = tooltip.watch(
    action({
      className: "round",
      icon: "minimize",
      label: text("MINIMIZE_CHAT_ACTION_LABEL"),
      onClick: () => engine.leave("minimize_chat"),
    })
  );
  const close = action({
    className: isInline ? "button outlined" : "round",
    icon: isInline ? undefined : "close",
    onClick() {
      if (state.engaged && !state.ended) {
        engine.ratings.ask();
      } else {
        engine.leave("close_chat");
      }
    },
  });
  tooltip.watch(close);
  const bar = element(
    "header",
    { class: "bar", role: "banner" },
    settingsButton,
    face,
    title,
    isInline ? undefined : minimize,
    close
  );
  const slow = element("div", { class: "slow" });
  const busy = status();
  const error = element("div", { class: "alerts" });
  const showError = createSlot(error);
  // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
  const warning = createCallWarning(ui, () => node);
  const over = createCallOver(ui);
  const muted = createMutedBanner(ui);
  const glow = element(
    "div",
    { "aria-hidden": "true", class: "glow", hidden: true },
    element("i"),
    element("i"),
    element("i")
  );
  const thread = createThread(ui);
  const toast = createToast(ui);
  const screen = element("div", { class: "screen" });
  const showScreen = createSlot(screen);
  const main = element(
    "main",
    {},
    thread.node,
    thread.live,
    thread.notice,
    ...toast.nodes,
    busy,
    composer.node
  );
  const again = element("div", { class: "again" });
  const footer = element("div", { class: "foot" });
  const showAgain = createSlot(again);
  const showFooter = createSlot(footer);
  const drop = element(
    "div",
    { class: "drop", hidden: true },
    text("DROP_FILE")
  );
  const node = element(
    "section",
    { class: "chat", role: isInline ? "presentation" : "dialog", tabindex: -1 },
    glow,
    bar,
    ...warning.nodes,
    over.node,
    slow,
    muted.node,
    error,
    screen,
    main,
    again,
    footer,
    drop
  );
  const banner = element("div", {
    class: "test-banner",
    hidden: true,
    role: "status",
  });
  bar.after(banner);
  root.append(thanks, node);
  scope.add(() => {
    thanks.remove();
    node.remove();
  });

  node.addEventListener("dragover", (event) => {
    if (hasFiles(event)) {
      event.preventDefault();
      drop.hidden = !composer.canAttach();
    }
  });
  node.addEventListener("dragleave", (event) => {
    const { relatedTarget } = event;
    if (!(relatedTarget instanceof Node && node.contains(relatedTarget))) {
      drop.hidden = true;
    }
  });
  node.addEventListener("drop", (event) => {
    if (hasFiles(event)) {
      event.preventDefault();
      drop.hidden = true;
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0 && composer.canAttach()) {
        engine.files.choose(files);
      }
    }
  });

  let wasCall = false;
  const updateBar = (isCall: boolean) => {
    const agent = state.live ? activeAgent(state) : undefined;
    const name = senderName(context, agent);
    setText(title, name);
    if (!isInline) {
      setAttribute(node, "aria-label", name);
    }
    showFace(JSON.stringify(agent ?? null), () => [avatar(ui, agent)]);
    setAttribute(
      settingsButton,
      "aria-label",
      text(isCall ? "MORE_OPTIONS" : "SETTINGS")
    );
    setAttribute(settingsButton, "aria-haspopup", isCall ? "menu" : undefined);
    if (!isCall) {
      menu.close();
      settingsButton.removeAttribute("aria-expanded");
    }
    const canEnd = state.engaged && !state.ended;
    const ends = isInline || canEnd;
    setAttribute(
      close,
      "aria-label",
      text(ends ? "END_CHAT_ACTION_LABEL" : "CLOSE")
    );
    close.hidden = isCall;
    close.disabled = isInline && !canEnd;
    if (isInline) {
      setText(close, text("END_CHAT_ACTION_LABEL"));
    }
  };
  const updateNotices = () => {
    setText(thanks, state.thanked ? text(state.thanked) : "");
    const isDegraded =
      state.connection !== "connected" && context.transcript.all.length > 0;
    const isSlow = state.outage === "slow";
    setAttribute(slow, "role", isSlow ? "status" : undefined);
    const slowText = text(
      isDegraded ? "REALTIME_DEGRADED" : "DEFAULT_PARTIAL_OUTAGE_MESSAGE"
    );
    setText(slow, isSlow ? slowText : "");
    const problem = problemOf(state);
    showError(JSON.stringify(problem ?? null), () =>
      problem
        ? [
            element(
              "div",
              { class: "alert", role: "alert" },
              icon("error"),
              text(problem.key, problem.values)
            ),
          ]
        : []
    );
  };
  return {
    composer,
    node,
    setBanner(label: string | null) {
      banner.hidden = !label;
      setText(banner, label ?? "");
    },
    thread,
    update() {
      const isCall = isInCall(state.voice);
      updateBar(isCall);
      updateNotices();
      const shown = screenOf(ui);
      screen.hidden = shown === undefined;
      main.hidden = shown !== undefined;
      screen.classList.toggle("is-down", shown?.key === "outage");
      // Nothing but the problem is left to announce.
      for (const quiet of [thanks, warning.spoken, muted.node]) {
        quiet.hidden = shown?.key === "outage";
      }
      showScreen(shown?.key ?? "", () => shown?.build() ?? []);
      const { voice } = state;
      glow.hidden = !isCall;
      node.classList.toggle("in-call", isCall);
      glow.classList.toggle(
        "moving",
        voice?.phase === "speaking" || voice?.awaiting === true
      );
      warning.update();
      muted.update();
      thread.update();
      glow.classList.toggle("compact", thread.hasTurn);
      toast.update();
      composer.update();
      over.update(
        composer.text.trim() !== "" || hasDraft(state) || state.secret
      );
      showAgain(JSON.stringify([state.live, state.activating]), () =>
        shown ? [] : renderRestart(ui)
      );
      showFooter("footer", () => renderFooter(ui));
      const isOver = wasCall && !isCall && !voice?.problem?.title;
      wasCall = isCall;
      if (isOver && state.opened && document.hasFocus()) {
        composer.focus();
      }
      sheets.update(
        state.opened ? (dialogOf(ui) ?? settings.sheet) : undefined
      );
    },
  };
};
export type Chat = ReturnType<typeof createChat>;
