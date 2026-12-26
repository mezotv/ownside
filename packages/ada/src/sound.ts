const pitches = [660, 880];

/** Play a short tone for a new message. Browsers ask for an earlier visitor action. */
export const createSound = () => {
  let context: AudioContext | undefined;
  return {
    dispose() {
      context?.close();
      context = undefined;
    },
    play(tones: readonly number[] = pitches) {
      if (!navigator.userActivation?.hasBeenActive) {
        return;
      }
      context ??= new AudioContext();
      const { currentTime } = context;
      for (const [index, pitch] of tones.entries()) {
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
export type Sound = ReturnType<typeof createSound>;
