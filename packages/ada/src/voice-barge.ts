import type { Scope } from "@ownside/widget/scope";

const waits = { confirm: 2000, onset: 200, silent: 4000 };

type Stop = ReturnType<Scope["timeout"]>;

export interface BargeOptions {
  /** Lower the volume of the agent, or bring it back. */
  duck: (quiet: boolean) => void;
  isPlaying: () => boolean;
}

/** Make room for a visitor who speaks while the agent does. */
export const createBarge = (
  scope: Scope,
  { duck, isPlaying }: BargeOptions
) => {
  let isSpeaking = false;
  let isQuiet = false;
  let hasText = false;
  let startedAt = 0;
  let stopOnset: Stop | undefined;
  let stopConfirm: Stop | undefined;
  let stopSilent: Stop | undefined;

  const release = () => {
    stopOnset?.();
    stopConfirm?.();
    stopSilent?.();
    if (isQuiet) {
      isQuiet = false;
      duck(false);
    }
  };
  /** Noises are short, so the agent only gets quieter after a moment. */
  const consider = () => {
    if (!isSpeaking || isQuiet || !isPlaying()) {
      return;
    }
    stopOnset?.();
    const spoken = Date.now() - startedAt;
    stopOnset = scope.timeout(
      () => {
        if (!isSpeaking || !isPlaying()) {
          return;
        }
        isQuiet = true;
        duck(true);
        if (!hasText) {
          stopSilent = scope.timeout(
            release,
            Math.max(0, waits.silent - (Date.now() - startedAt))
          );
        }
      },
      Math.max(0, waits.onset - spoken)
    );
  };
  return {
    consider,
    release,
    speak(speaking: boolean) {
      isSpeaking = speaking;
      stopConfirm?.();
      if (speaking) {
        startedAt = Date.now();
        consider();
      } else if (isQuiet) {
        stopConfirm = scope.timeout(release, waits.confirm);
      } else {
        stopOnset?.();
      }
    },
    /** The service starts to understand what the visitor says. */
    understand(understood: boolean) {
      hasText = understood;
      stopSilent?.();
      if (!understood) {
        release();
      }
    },
  };
};
