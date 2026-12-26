const notes = { fun: [523, 659, 784], twig: [740, 554] } as const;

/** Play short tones. The page needs an earlier visitor action, as browsers require. */
export const createSound = () => {
  let audio: AudioContext | undefined;
  return {
    dispose() {
      void audio?.close();
      audio = undefined;
    },
    play(name: keyof typeof notes) {
      if (!navigator.userActivation?.hasBeenActive) {
        return;
      }
      audio ??= new AudioContext();
      const { currentTime } = audio;
      for (const [index, pitch] of notes[name].entries()) {
        const start = currentTime + index * 0.09;
        const gain = audio.createGain();
        const tone = audio.createOscillator();
        tone.frequency.value = pitch;
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
        tone.connect(gain).connect(audio.destination);
        tone.start(start);
        tone.stop(start + 0.18);
      }
    },
  };
};
export type Sound = ReturnType<typeof createSound>;
