import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

import type { Engine } from "./engine.js";
import { plainText } from "./markdown.js";
import { senderName } from "./state.js";
import { action, createSlot } from "./ui.js";
import { openCaptions } from "./voice-captions.js";
import { createCallButtons } from "./voice-controls.js";
import { isInCall } from "./voice-state.js";
import { createTimer } from "./voice-timer.js";
import { createCallWarning, createMutedBanner } from "./voice-view.js";

/** The call goes on in a small card while the chat is closed. */
export const createCallCard = (
  root: ShadowRoot,
  engine: Engine,
  scope: Scope
) => {
  const { context, state } = engine;
  const text = context.labels.text.bind(context.labels);
  const shared = { engine, refresh: () => context.changed(), scope, text };
  const buttons = createCallButtons(shared);
  const timer = createTimer(shared);
  const said = element("div", {
    "aria-live": "off",
    class: "card-said",
    dir: "auto",
  });
  const show = createSlot(said);
  const open = action({
    className: "call-button open",
    icon: "external",
    label: text("VOICE_RELAUNCH"),
    onClick: () => engine.open(),
  });
  // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
  const warning = createCallWarning(shared, () => card);
  const muted = createMutedBanner(shared);
  const card: HTMLElement = element(
    "section",
    { "aria-label": senderName(context), class: "call-card", role: "dialog" },
    element(
      "div",
      { "aria-hidden": "true", class: "glow" },
      element("i"),
      element("i"),
      element("i")
    ),
    ...warning.nodes,
    muted.node,
    said,
    element("div", { class: "card-controls" }, timer.node, buttons.node, open)
  );
  root.append(card);
  return {
    focus: () => open.focus({ preventScroll: true }),
    /** Tells whether there is something to show. */
    update() {
      if (!isInCall(state.voice)) {
        return false;
      }
      buttons.update();
      timer.update();
      warning.update();
      muted.update();
      const before = state.voice?.before;
      const messages = context.transcript.all.filter(
        ({ key }) => !before?.has(key)
      );
      const last = messages.findLast(
        ({ content, sender }) => sender !== "user" && content.type === "text"
      );
      const caption = openCaptions(state.voice, messages).findLast(
        ({ role }) => role === "agent"
      );
      const words = caption?.text ?? (last ? plainText(last.body) : "");
      show(words, () => [words ? element("p", {}, words) : undefined]);
      return true;
    },
  };
};
