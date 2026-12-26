import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, isOwn, partsOf } from "./data.js";
import type { Data } from "./data.js";

/** Frequency in hertz and length in seconds of this package's own tones. */
const tones = {
  failed: { frequency: 220, length: 0.25 },
  notification: { frequency: 880, length: 0.3 },
  operator: { frequency: 660, length: 0.2 },
  submit: { frequency: 520, length: 0.12 },
} as const;
export type Sound = keyof typeof tones;

const quietTime = 3000;
const volume = 0.08;
/** The last part of each conversation that made a sound. */
const playedKey = "intercom.played-notifications";
const dismissedPart = -1;

/** Short tones for messages. The browser decides whether the page may play them. */
export const createSounds = (
  data: Data,
  signal: AbortSignal,
  muted: () => boolean
) => {
  let context: AudioContext | undefined;
  let last = -Infinity;
  const played: Fields = {
    ...parseFields(readStorage("localStorage", playedKey)),
  };
  signal.addEventListener(
    "abort",
    () => {
      void context?.close();
    },
    { once: true }
  );

  const play = (sound: Sound) => {
    if (
      data.app.audio_enabled !== true ||
      muted() ||
      !("AudioContext" in window)
    ) {
      return;
    }
    context ??= new AudioContext();
    const { frequency, length } = tones[sound];
    const tone = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
    tone.connect(gain).connect(context.destination);
    tone.start();
    tone.stop(now + length);
  };
  const notify = (sound: Sound) => {
    const now = performance.now();
    if (now - last >= quietTime) {
      last = now;
      play(sound);
    }
  };
  const store = (id: string, part: number | string) => {
    played[id] = part;
    writeStorage("localStorage", playedKey, JSON.stringify(played));
  };

  return {
    /** A sound for the newest part of unread conversations, once for each part. */
    announce(conversations: readonly Fields[]) {
      const fresh = conversations.flatMap((conversation) => {
        const id = idOf(conversation.id);
        const part = partsOf(conversation).at(-1);
        const known = played[id];
        if (
          !part ||
          conversation.read === true ||
          isOwn(part) ||
          known === dismissedPart ||
          idOf(known) === idOf(part.id)
        ) {
          return [];
        }
        store(id, idOf(part.id));
        return [part];
      });
      if (fresh.length) {
        const bot = fresh.some(
          ({ author }) => fieldsOf(author).is_bot === true
        );
        notify(bot ? "operator" : "notification");
      }
    },
    /** Conversations that the visitor dismissed stay silent. */
    dismiss(ids: readonly string[]) {
      for (const id of ids) {
        store(id, dismissedPart);
      }
    },
    notify,
    play,
    /** Remember what is on the screen without a sound. */
    see(conversation: Fields) {
      const part = partsOf(conversation).at(-1);
      if (part) {
        store(idOf(conversation.id), idOf(part.id));
      }
    },
  };
};

export type Sounds = ReturnType<typeof createSounds>;
