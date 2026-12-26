import { every } from "@ownside/core/client";

import { pageHeight } from "./page.js";

const heightChecks = 10;
const heightDelay = 300;

/** Count the time while the page has the visitor's attention. */
export const stopwatch = () => {
  let startedAt: number | undefined;
  let total = 0;
  const read = () =>
    total + (startedAt === undefined ? 0 : Date.now() - startedAt);
  return {
    pause() {
      total = read();
      startedAt = undefined;
    },
    read,
    reset() {
      startedAt = undefined;
      total = 0;
    },
    start() {
      startedAt ??= Date.now();
    },
  };
};

/** Remember the lowest point of the page that the visitor has seen. */
export const scrollDepth = (signal: AbortSignal) => {
  let height = 0;
  let deepest = 0;
  let scheduled = false;
  const visible = () => Math.min(window.scrollY + window.innerHeight, height);
  window.addEventListener(
    "scroll",
    () => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(() => {
          deepest = Math.max(deepest, visible());
          scheduled = false;
        });
      }
    },
    { passive: true, signal }
  );
  window.addEventListener(
    "load",
    () => {
      height = pageHeight();
      let remaining = heightChecks;
      // Images and late content keep changing the height for a while.
      const stop = every(signal, heightDelay, () => {
        height = pageHeight();
        remaining -= 1;
        if (remaining <= 0) {
          stop();
        }
      });
    },
    { signal }
  );
  return {
    get percent() {
      return height ? Math.min(Math.round((deepest / height) * 100), 100) : 0;
    },
    get seen() {
      return deepest > 0;
    },
    start() {
      height = pageHeight();
      deepest = visible();
    },
  };
};
