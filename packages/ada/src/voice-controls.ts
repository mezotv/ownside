import { element } from "@ownside/widget/dom";

import { hasDraft } from "./state.js";
import { action, createSlot, setAttribute } from "./ui.js";
import type { Ui } from "./ui.js";
import { isInCall } from "./voice-state.js";
import { createTimer } from "./voice-timer.js";

type Shared = Pick<Ui, "engine" | "refresh" | "scope" | "text">;

/** The buttons for the microphone and for the end of a call. */
export const createCallButtons = (
  { engine, scope, text }: Shared,
  onLeave?: () => void
) => {
  const { state, voice } = engine;
  const node = element("span", { class: "call-buttons" });
  const show = createSlot(node);
  const stop = voice.onLevel((level) =>
    node.style.setProperty("--ada-level", String(level))
  );
  scope.add(() => stop());
  return {
    node,
    update() {
      const { voice: call } = state;
      const isMuted = call?.muted === true;
      show(JSON.stringify([isInCall(call), isMuted]), () => {
        if (!isInCall(call)) {
          return [];
        }
        return [
          action({
            className: isMuted ? "call-button mute muted" : "call-button mute",
            focus: "mute",
            icon: isMuted ? "microphoneOff" : "microphone",
            label: text(isMuted ? "VOICE_UNMUTE_LABEL" : "VOICE_MUTE_LABEL"),
            onClick: () => voice.setMuted(!isMuted),
          }),
          action({
            className: "call-button stop",
            focus: "end-call",
            icon: "end",
            label: text("VOICE_END_CALL_LABEL"),
            onClick() {
              voice.end();
              onLeave?.();
            },
          }),
        ];
      });
    },
  };
};

/** What the message field shows for calls: the way in, and the buttons during one. */
export const createVoiceControls = (ui: Ui, onLeave: () => void) => {
  const { engine, refresh, text, tooltip } = ui;
  const { state, voice } = engine;
  const buttons = createCallButtons(ui, onLeave);
  const timer = createTimer(ui);
  let isUnfolded = false;
  const start = tooltip.watch(
    action({
      className: "send call",
      icon: "voice",
      label: text("VOICE_START_CALL"),
      onClick: voice.start,
    })
  );
  const unfold = action({
    className: "call-fold",
    icon: "forward",
    label: text("VOICE_SHOW_CALL_CONTROLS"),
    onClick() {
      isUnfolded = true;
      refresh();
    },
  });
  const node = element("div", { class: "call-row" }, unfold, buttons.node);
  return {
    /** Typing hides the buttons again. */
    fold() {
      isUnfolded = false;
    },
    node,
    start,
    timer: timer.node,
    update(typed: string, isFocused: boolean, canStart: boolean) {
      const isCall = isInCall(state.voice);
      const isWriting = typed !== "" || isFocused || hasDraft(state);
      const isFolded = isCall && isWriting && !isUnfolded;
      buttons.update();
      timer.update();
      node.hidden = !isCall;
      timer.node.hidden = !isCall;
      buttons.node.hidden = isFolded;
      unfold.hidden = !isFolded;
      const isOffered =
        canStart &&
        !isCall &&
        voice.isOffered &&
        typed === "" &&
        !hasDraft(state);
      start.hidden = !isOffered;
      start.disabled = voice.isBlocked;
      setAttribute(start, "aria-label", text("VOICE_START_CALL"));
      return isOffered;
    },
  };
};
export type VoiceControls = ReturnType<typeof createVoiceControls>;
