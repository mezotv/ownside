import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { LabelKey } from "./english.js";
import { icon } from "./icons.js";
import type { Sheet } from "./sheet-view.js";
import { action, createSlot, setAttribute, setText, status } from "./ui.js";
import type { Ui } from "./ui.js";
import { isInCall, nextWarning } from "./voice-state.js";
import type { VoiceEnd, VoiceNote, VoiceWarning } from "./voice-state.js";
import { durationText } from "./voice-timer.js";

const endings: Record<VoiceEnd, LabelKey> = {
  client: "VOICE_STOPPED_DURATION",
  conversation: "VOICE_MODE_CONVERSATION_RESET",
  disabled: "VOICE_MODE_DISABLED",
  failed: "VOICE_MODE_ENDED_ERROR",
  handoff: "VOICE_CALL_TRANSFERRED",
  idle: "VOICE_MODE_ENDED_INACTIVITY",
  limit: "VOICE_MODE_ENDED_MAX_DURATION",
  lost: "VOICE_MODE_RECONNECT_FAILED",
  other: "VOICE_CALL_ENDED",
  restart: "VOICE_MODE_SERVICE_RESTART",
};

export const noteText = (
  { text }: Pick<Ui, "text">,
  { duration = 0, reason }: VoiceNote
) =>
  reason
    ? text(endings[reason], { duration: durationText(duration) })
    : text("VOICE_CALL_STARTED");

/** A line in the conversation where a call started or ended. */
export const renderNote = ({ text }: Pick<Ui, "text">, note: VoiceNote) =>
  element(
    "div",
    { class: "divider call-note" },
    element("span", { role: "separator" }),
    element(
      "p",
      {},
      text(note.reason ? "VOICE_CALL_ENDED" : "VOICE_CALL_STARTED")
    ),
    element("span", { role: "separator" })
  );

let overCount = 0;
/** Says that the last call ended because of the time. */
export const createCallOver = ({
  engine,
  text,
}: Pick<Ui, "engine" | "text">) => {
  const { state, voice } = engine;
  overCount += 1;
  const id = `call-over-${overCount}`;
  const node = element("div", { class: "call-over" });
  const show = createSlot(node);
  return {
    node,
    update(isWriting: boolean) {
      const { voiceOver: over } = state;
      const isShown = over && !state.voice && voice.isOffered;
      // The message field shows its own way back into a call while it is empty.
      const signature = isShown ? [over.id, isWriting, voice.isBlocked] : [];
      show(JSON.stringify(signature), () =>
        isShown
          ? [
              element(
                "div",
                { "aria-labelledby": id, class: "call-warning", role: "group" },
                icon("warning"),
                element(
                  "div",
                  {},
                  element("span", { id }, noteText({ text }, over)),
                  isWriting
                    ? action(
                        {
                          className: "button primary small-button",
                          disabled: voice.isBlocked,
                          focus: "call-again",
                          onClick: voice.start,
                        },
                        text("VOICE_START_CALL")
                      )
                    : undefined
                )
              ),
            ]
          : []
      );
    },
  };
};

/** The question before the first call, and what to do without a microphone. */
export const voiceDialog = (ui: Ui): Sheet | undefined => {
  const { engine, text } = ui;
  const { context, state, voice } = engine;
  const call = state.voice;
  const button = (label: LabelKey, className: string, onClick: () => void) =>
    action(
      { className: `button ${className}`, focus: className, onClick },
      text(label)
    );
  if (call?.phase === "notice") {
    const { privacyLink } = context.account;
    return {
      build: () => [
        element("h2", { class: "question light" }, text("VOICE_NOTICE_TITLE")),
        element(
          "p",
          { class: "message-text quiet" },
          text("VOICE_NOTICE_BODY")
        ),
        privacyLink
          ? element(
              "p",
              { class: "message-text" },
              element(
                "a",
                {
                  class: "link",
                  href: privacyLink,
                  rel: "noopener noreferrer",
                  target: "_blank",
                },
                text("VOICE_NOTICE_PRIVACY")
              )
            )
          : undefined,
        voice.isBlocked
          ? undefined
          : button("VOICE_NOTICE_START", "primary", voice.accept),
        button("VOICE_NOTICE_DECLINE", "soft", voice.end),
      ],
      dismiss: voice.end,
      keepsShade: true,
      key: "voice-notice",
      label: text("VOICE_NOTICE_TITLE"),
      signature: String(voice.isBlocked),
    };
  }
  const problem = call?.problem;
  if (!problem?.title) {
    return;
  }
  return {
    build: () => [
      icon("warning"),
      element("h2", {}, text(problem.title ?? problem.key)),
      element("p", { class: "message-text quiet" }, text(problem.key)),
      problem.retry
        ? button("VOICE_RELAUNCH", "primary", voice.start)
        : undefined,
      button("VOICE_CONTINUE_CHAT", "plain", voice.end),
    ],
    className: "center",
    dismiss: voice.end,
    keepsShade: true,
    key: "voice-problem",
    label: text(problem.title),
    role: "alertdialog",
    signature: problem.key,
  };
};

const warningText = (
  { text }: Pick<Ui, "text">,
  { endsAt, kind }: VoiceWarning
) => {
  const left = Math.max(0, endsAt - Date.now());
  return kind === "idle"
    ? text("VOICE_IDLE_WARNING", {
        seconds: Math.max(1, Math.ceil(left / 10_000)) * 10,
      })
    : text("VOICE_MAX_DURATION_WARNING", {
        seconds: Math.max(1, Math.ceil(left / 1000)),
      });
};
/** Anything the visitor does in the chat shows that they are still there. */
const activities = ["input", "keydown", "pointerdown", "wheel"] as const;
let warningCount = 0;
/** Says that the call ends soon. Any activity in its surroundings extends the call. */
export const createCallWarning = (
  { engine, scope, text }: Pick<Ui, "engine" | "scope" | "text">,
  surroundings: () => HTMLElement
) => {
  const { state, voice } = engine;
  warningCount += 1;
  const id = `call-warning-${warningCount}`;
  const spoken = status();
  const label = element("span", { id });
  const extend = action(
    {
      className: "button primary small-button",
      focus: "extend",
      onClick: voice.extend,
    },
    text("VOICE_EXTEND")
  );
  const node = element(
    "section",
    { "aria-labelledby": id, class: "call-warning", hidden: true },
    icon("warning"),
    element("div", {}, label, extend)
  );
  let shown: VoiceWarning | undefined;
  let watched: HTMLElement | undefined;
  const count = () => {
    if (shown) {
      setText(label, warningText({ text }, shown));
    }
  };
  const act = (event: Event) => {
    if (!event.composedPath().includes(extend)) {
      voice.extend();
    }
  };
  const watch = (next?: HTMLElement) => {
    if (next !== watched) {
      for (const name of activities) {
        watched?.removeEventListener(name, act, true);
        next?.addEventListener(name, act, { capture: true, passive: true });
      }
      watched = next;
    }
  };
  scope.interval(count, 1000);
  scope.add(() => watch());
  return {
    nodes: [spoken, node],
    spoken,
    update() {
      const next = nextWarning(state.voice);
      if (next === shown) {
        return;
      }
      shown = next;
      node.hidden = next === undefined;
      extend.hidden = !(next?.kind === "limit" && next.extendable);
      // The seconds go on without a new announcement for each of them.
      setText(spoken, next ? warningText({ text }, next) : "");
      count();
      const isExtendable = state.voice?.warnings.some(
        (item) => item.extendable
      );
      watch(isExtendable ? surroundings() : undefined);
    },
  };
};
/** Tells that nobody hears the visitor. */
export const createMutedBanner = ({
  engine,
  text,
}: Pick<Ui, "engine" | "text">) => {
  const node = element("div", { class: "call-muted", role: "status" });
  const show = createSlot(node);
  return {
    node,
    update() {
      const call = engine.state.voice;
      const isMuted = isInCall(call) && call?.muted === true;
      show(String(isMuted), () =>
        isMuted ? [icon("microphoneOff"), text("VOICE_MUTED_BANNER")] : []
      );
    },
  };
};

const phaseText = (
  { text }: Ui,
  isThinking: boolean,
  phase: string,
  muted: boolean
) => {
  switch (phase) {
    case "connecting": {
      return text("VOICE_STATUS_CONNECTING");
    }
    case "reconnecting": {
      return text("VOICE_STATUS_RECONNECTING");
    }
    case "speaking": {
      return text("VOICE_STATUS_SPEAKING");
    }
    case "listening": {
      return isThinking || muted ? "" : text("VOICE_STATUS_LISTENING");
    }
    default: {
      return "";
    }
  }
};
/** Why the last call ended. */
const endText = (ui: Ui) => {
  const { voice, voiceNotes } = ui.engine.state;
  if (voice?.problem) {
    const { key, title } = voice.problem;
    return ui.text(title ? "VOICE_ERROR_GENERIC" : key);
  }
  const last = voiceNotes.at(-1);
  return last?.reason ? noteText(ui, last) : "";
};

/** Announces what the call is doing. Problems show up below the messages. */
export const createVoiceStatus = (ui: Ui) => {
  const { engine, text } = ui;
  const { state, voice } = engine;
  const node = element("div", { class: "call-status" });
  const show = createSlot(node);
  const spoken = status();
  // Accounts without calls do not need the announcements.
  spoken.removeAttribute("role");
  let wasCall = false;
  return {
    nodes: [spoken, node],
    update() {
      const call = state.voice;
      const isCall = isInCall(call);
      if (isCall || voice.isOffered) {
        setAttribute(spoken, "role", "status");
      }
      const problem = call?.problem?.title ? undefined : call?.problem;
      if (isCall && call) {
        setText(spoken, phaseText(ui, call.awaiting, call.phase, call.muted));
      } else if (wasCall) {
        setText(spoken, endText(ui));
      }
      wasCall = isCall;
      const isBlocked = isCall && call?.blocked === true;
      const signature = [
        problem,
        isBlocked,
        problem && voice.isBlocked,
        voice.isOffered,
      ];
      show(JSON.stringify(signature), (): Child[] => {
        if (isBlocked) {
          return [
            element("p", { role: "alert" }, text("VOICE_ERROR_AUDIO_BLOCKED")),
            action(
              {
                className: "button outlined small-button",
                focus: "enable-audio",
                onClick: voice.enableAudio,
              },
              text("VOICE_ENABLE_AUDIO")
            ),
          ];
        }
        if (problem) {
          return [
            element("p", { role: "alert" }, text(problem.key)),
            problem.retry && voice.isOffered
              ? action(
                  {
                    className: "button outlined small-button",
                    disabled: voice.isBlocked,
                    focus: "retry-call",
                    onClick: voice.start,
                  },
                  text("VOICE_RETRY_CALL")
                )
              : undefined,
          ];
        }
        return [];
      });
    },
  };
};
