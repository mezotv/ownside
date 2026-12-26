import { later } from "@ownside/core/client";

const span = 1000;
/** More rounds than this in a second mean that a change fights the page. */
export const roundLimit = 10;

/** Count rounds of work, at most one for each task of the event loop. */
export const createRate = (
  signal: AbortSignal,
  counted: (rounds: number) => void,
  overheated: () => void
) => {
  let rounds = 0;
  let isCounting = false;
  counted(0);
  return () => {
    if (isCounting) {
      return;
    }
    isCounting = true;
    later(signal, 0, () => {
      isCounting = false;
    });
    rounds += 1;
    later(signal, span, () => {
      rounds -= 1;
    });
    if (rounds <= roundLimit) {
      counted(rounds);
    }
    if (rounds === roundLimit) {
      overheated();
    }
  };
};
