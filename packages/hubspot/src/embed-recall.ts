import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields } from "@ownside/core/values";

import { captchaName } from "./embed-parts.js";
import type { EmbedState } from "./embed-state.js";

const pause = 500;
const prefix = "hs-form-resume:";
/** Remove the answers that visitors left in forms, of every account. */
export const forgetAnswers = () => {
  try {
    const names = Object.keys(globalThis.localStorage);
    for (const name of names) {
      if (name.startsWith(prefix)) {
        globalThis.localStorage.removeItem(name);
      }
    }
  } catch {
    // The browser may deny access to its storage.
  }
};
/** Keep the answers in this browser, for the next form of the account. */
export const createRecall = (
  portalId: string,
  state: EmbedState,
  signal: AbortSignal
) => {
  const key = `${prefix}${portalId}`;
  const read = () => parseFields(readStorage("localStorage", key)) ?? {};
  let waiting: (() => void) | undefined;
  const save = () => {
    if (signal.aborted) {
      return;
    }
    const values = [...state.answers.values()]
      .filter(
        ({ part, value }) =>
          value !== undefined &&
          part.kind !== "file" &&
          part.name !== captchaName
      )
      .map(({ part, value }) => [part.name, value] as const);
    writeStorage(
      "localStorage",
      key,
      JSON.stringify({ ...read(), ...Object.fromEntries(values) })
    );
  };
  return {
    /** The visitor typed something. */
    follow() {
      waiting?.();
      waiting = later(signal, pause, save);
    },
    restore: () => state.restore(read()),
    save,
  };
};
