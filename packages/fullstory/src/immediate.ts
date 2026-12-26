import { later } from "@ownside/core/client";

import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";

const delay = 100;
const urgent = new Set<number>([
  kinds.click,
  kinds.mouseDown,
  kinds.mouseUp,
  kinds.touchStart,
  kinds.touchEnd,
  kinds.touchCancel,
  kinds.blur,
  kinds.navigate,
  kinds.firstNavigate,
  kinds.event,
  kinds.variables,
  kinds.watchedVisible,
]);

/** Send important events almost at once instead of with the next upload. */
export const immediateMode = (
  signal: AbortSignal,
  quiet: number,
  send: () => void
) => {
  const ready = Date.now() + quiet;
  let planned = false;
  return ({ Kind }: RecordedEvent) => {
    if (planned || !urgent.has(Kind) || Date.now() < ready) {
      return;
    }
    planned = true;
    later(signal, delay, () => {
      planned = false;
      send();
    });
  };
};
