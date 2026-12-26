const pitches = [587, 784];

/** Play two short tones for a new answer. Browsers need an earlier visitor action. */
export const createSound = (signal: AbortSignal) => {
  let context: AudioContext | undefined;
  signal.addEventListener(
    "abort",
    () => {
      void context?.close();
    },
    { once: true }
  );
  return () => {
    if (signal.aborted || !navigator.userActivation?.hasBeenActive) {
      return;
    }
    context ??= new AudioContext();
    const { currentTime } = context;
    for (const [index, pitch] of pitches.entries()) {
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
  };
};
