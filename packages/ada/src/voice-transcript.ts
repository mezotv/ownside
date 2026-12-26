import { numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { VoiceCaption, VoiceState } from "./voice-state.js";

export interface TranscriberOptions {
  /** The keys of the messages in the conversation. */
  messages: () => Iterable<string>;
  /** The service understands something, or it has understood everything. */
  understand: (understood: boolean) => void;
}

/** Keep what was just said until its message arrives. */
export const createTranscriber = (
  voice: VoiceState,
  { messages, understand }: TranscriberOptions
) => {
  const finished = new Set<string>();
  let open: string | undefined;

  const put = (caption: VoiceCaption) => {
    const { role } = caption;
    const before = voice.captions.find(
      (item) => item.role === role && !item.refused
    );
    const isLate =
      before?.turn !== undefined &&
      caption.turn !== undefined &&
      before.turn > caption.turn;
    const isSame =
      before !== undefined &&
      ((before.utterance !== undefined &&
        before.utterance === caption.utterance) ||
        (before.turn !== undefined && before.turn === caption.turn));
    if (isLate || (isSame && before.final && !caption.final)) {
      return;
    }
    const known =
      role === "user"
        ? ((isSame ? before.known : undefined) ?? new Set(messages()))
        : undefined;
    voice.captions = [
      ...voice.captions.filter((item) => item !== before),
      { ...caption, known },
    ];
  };
  const refuse = (caption: VoiceCaption, reason: string | undefined) => {
    const { text, utterance } = caption;
    const kept = voice.captions.filter((item) => item.utterance !== utterance);
    const retry = text !== "" && reason !== "interaction_already_answered";
    voice.captions = text
      ? [...kept, { ...caption, refused: true, retry }]
      : kept;
    voice.awaiting = false;
  };

  return {
    /** The agent takes back what it was going to say. */
    forget(turn: number) {
      voice.captions = voice.captions.filter(
        (item) => item.role === "user" || item.turn !== turn
      );
    },
    read(data: Fields) {
      const role = data.role === "agent" ? "agent" : "user";
      const isRefused = data.accepted === false;
      const caption: VoiceCaption = {
        final: data.final === true,
        refused: false,
        retry: false,
        role,
        text: textOf(data.text) ?? "",
        turn: numberOf(data.turn_id),
        utterance: textOf(data.utterance_id),
      };
      if (role === "agent") {
        put(caption);
        return;
      }
      const name = caption.utterance ?? "";
      if (finished.has(name)) {
        return;
      }
      if (!caption.final && !isRefused) {
        open = name;
        understand(true);
      } else {
        finished.add(name);
        // An older utterance ends while the visitor already says the next one.
        if (open === undefined || open === name) {
          open = undefined;
          understand(false);
        } else if (!isRefused) {
          return;
        }
      }
      if (isRefused) {
        refuse(caption, textOf(data.reason));
        return;
      }
      if (caption.final) {
        voice.awaiting = caption.text !== "" && caption.turn !== undefined;
      }
      put(caption);
    },
  };
};
