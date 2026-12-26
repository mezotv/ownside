const notes = {
  message: [660, 880],
  ring: [523, 659, 784],
  sent: [440],
} as const;
export type Sound = keyof typeof notes;

/** Play short tones. The page needs an earlier visitor action, as browsers require. */
export const createSound = () => {
  let context: AudioContext | undefined;
  let muted = false;
  return {
    dispose() {
      context?.close();
      context = undefined;
    },
    mute(next: boolean) {
      muted = next;
    },
    play(name: Sound) {
      const { userActivation } = navigator;
      if (muted || !userActivation?.hasBeenActive) {
        return;
      }
      context ??= new AudioContext();
      const { currentTime } = context;
      for (const [index, pitch] of notes[name].entries()) {
        const start = currentTime + index * 0.12;
        const gain = context.createGain();
        const tone = context.createOscillator();
        tone.frequency.value = pitch;
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
        tone.connect(gain).connect(context.destination);
        tone.start(start);
        tone.stop(start + 0.2);
      }
    },
  };
};
