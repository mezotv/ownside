import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { Message } from "./messages.js";
import type { Redaction } from "./redaction.js";
import { senderName } from "./state.js";
import { action, avatar, createSlot, hidden, status } from "./ui.js";
import type { Ui } from "./ui.js";
import type { Stage } from "./voice-stage.js";
import { isInCall } from "./voice-state.js";
import type { VoiceCaption, VoiceState } from "./voice-state.js";

/** Whether the message of a caption, or a later text, is in the conversation. */
const hasArrived = (caption: VoiceCaption, messages: readonly Message[]) =>
  messages.some(({ body, content, key, sender, turn }) => {
    const isVisitor = caption.role === "user";
    if (content.type !== "text" || (sender === "user") !== isVisitor) {
      return false;
    }
    if (turn !== undefined && caption.turn !== undefined) {
      return turn === caption.turn;
    }
    const isSame = body.trim() === caption.text.trim();
    return isVisitor
      ? caption.known?.has(key) !== true && (isSame || turn === undefined)
      : isSame;
  });

/** What was said in the call and is not a message yet. */
export const openCaptions = (
  voice: VoiceState | undefined,
  messages: readonly Message[]
) =>
  voice === undefined || !isInCall(voice)
    ? []
    : voice.captions.filter(
        (caption) =>
          caption.text !== "" &&
          !caption.refused &&
          (caption.role === "user" || caption.turn !== voice.holding) &&
          !hasArrived(caption, messages)
      );

/** What the visitor said without an effect. Most of it can be sent as a text. */
export const createUnsent = (ui: Ui, redact: Redaction) => {
  const { engine, text } = ui;
  const { state, voice } = engine;
  const again = status("", "unsent");
  const lost = status("", "unsent");
  const showAgain = createSlot(again);
  const showLost = createSlot(lost);
  return {
    nodes: [again, lost],
    update({ isBare }: Stage) {
      const all = state.voice?.captions.filter(({ refused }) => refused) ?? [];
      const unsent = isBare ? [] : [...state.voiceUnsent, ...all];
      const open = unsent.filter(({ retry }) => retry);
      const closed = unsent.filter(({ retry }) => !retry);
      showAgain(JSON.stringify(open), () =>
        open.map((caption) => {
          const said = redact(caption.text, true);
          const label = text("VOICE_TRANSCRIPT_NOT_SENT");
          return element(
            "div",
            {},
            element("p", { "aria-hidden": "true", dir: "auto" }, said),
            action(
              {
                className: "button outlined small-button",
                focus: `resend-${caption.utterance ?? ""}`,
                label: `${label}: ${said}`,
                onClick: () => voice.resend(caption),
              },
              label
            )
          );
        })
      );
      showLost(JSON.stringify(closed), () =>
        closed.map(({ text: said }) =>
          element(
            "div",
            {},
            element("p", { dir: "auto" }, redact(said, true)),
            element("p", {}, text("AGENT_FILE_TRANSFER_FAILURE"))
          )
        )
      );
    },
  };
};

export const createCaptions = (ui: Ui, redact: Redaction) => {
  const { engine, text } = ui;
  const { context, state } = engine;
  const node = element("div", { class: "captions" });
  const show = createSlot(node);
  const renderCaption = (caption: VoiceCaption): Child => {
    const isVisitor = caption.role === "user";
    const name = isVisitor ? text("VOICE_CAPTION_YOU") : senderName(context);
    const body = isVisitor ? redact(caption.text, true) : caption.text;
    return element(
      "div",
      { class: isVisitor ? "row visitor first" : "row helper first" },
      hidden(isVisitor ? `${name} ` : `${text("MESSAGE_FROM", { name })}: `),
      isVisitor ? undefined : avatar(ui),
      element(
        "div",
        { class: "content" },
        element(
          "div",
          { class: isVisitor ? "text" : "prose", dir: "auto" },
          isVisitor ? body : element("p", {}, body)
        )
      )
    );
  };
  return {
    node,
    update({ isBare, messages }: Stage) {
      const captions = isBare ? [] : openCaptions(state.voice, messages);
      show(JSON.stringify(captions), () => captions.map(renderCaption));
    },
  };
};
