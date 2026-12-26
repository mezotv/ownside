import { quietly } from "@ownside/core/async";

import type { Core } from "./core.js";
import type { Message } from "./records.js";

const mutedName = "soundNotificationDisabledKey";
const playedName = "lastPlayedTimestamp";
/** Pitch and start of the two notes. */
const notes = [
  { frequency: 587, start: 0 },
  { frequency: 880, start: 0.12 },
] as const;

const play = async () => {
  const audio = new AudioContext();
  try {
    if (audio.state === "suspended") {
      await audio.resume();
    }
    const { currentTime, destination } = audio;
    const ended = notes.map(({ frequency, start }) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const from = currentTime + start;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.12, from);
      volume.gain.exponentialRampToValueAtTime(0.001, from + 0.25);
      tone.connect(volume).connect(destination);
      tone.start(from);
      tone.stop(from + 0.25);
      const { promise, resolve } = Promise.withResolvers<null>();
      tone.addEventListener("ended", () => resolve(null), { once: true });
      return promise;
    });
    await Promise.all(ended);
  } finally {
    await audio.close();
  }
};

/** A short sound for messages that arrive while the visitor looks elsewhere. */
export const createSound = (core: Core) => {
  const { config, store } = core;
  let muted = store.readOwn(mutedName) === "true";
  return {
    get muted() {
      return muted;
    },
    notify(message: Message) {
      if (message.mine) {
        return;
      }
      const last = Number(store.readOwn(playedName) ?? 1);
      if (message.received <= last) {
        return;
      }
      store.writeOwn(playedName, String(message.received));
      const watching = document.hasFocus() && core.state.open;
      // Browsers refuse sound before the visitor used the page.
      const usable = navigator.userActivation?.hasBeenActive ?? false;
      if (config.sound && !muted && !watching && usable) {
        void quietly(play());
      }
    },
    toggle() {
      muted = !muted;
      store.writeOwn(mutedName, muted ? "true" : undefined);
    },
  };
};
export type Sound = ReturnType<typeof createSound>;
