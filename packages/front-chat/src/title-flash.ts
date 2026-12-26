import { every } from "@ownside/core/client";

import { second } from "./wire.js";

const visibleTurns = 3;

/** Alternate the title of the page with a note about a new message. */
export const createTitleFlash = (signal: AbortSignal) => {
  let original: string | undefined;
  let cancel: (() => void) | undefined;
  const stop = () => {
    cancel?.();
    cancel = undefined;
    if (original !== undefined) {
      document.title = original;
      original = undefined;
    }
  };
  signal.addEventListener("abort", stop, { once: true });
  return {
    start(note: string) {
      stop();
      const { title } = document;
      let turns = 0;
      original = title;
      cancel = every(signal, second, () => {
        document.title = turns % 2 === 0 ? note : title;
        turns += 1;
        if (!document.hidden && turns >= visibleTurns * 2) {
          stop();
        }
      });
    },
    stop,
  };
};
export type TitleFlash = ReturnType<typeof createTitleFlash>;
