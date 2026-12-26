import { later } from "@ownside/core/client";

/** The original takes the same lock, so only one of all open tabs answers. */
const name = "pubkey-bc||native||leader-election-channel";
const retryTime = 1000;

/**
 * Choose one open tab to speak for the store. The others follow the conversation and
 * stay silent. A browser without locks lets every tab speak.
 */
export const createLeader = (signal: AbortSignal) => {
  // Older browsers do not have this member.
  const { locks }: { locks?: LockManager } = navigator;
  if (!locks) {
    return { isLeader: () => true };
  }
  let leads = false;
  let failed = false;
  let release: (() => void) | undefined;

  const request = () => {
    if (release || signal.aborted) {
      return;
    }
    const waiting = new AbortController();
    const { promise: held, resolve } = Promise.withResolvers<null>();
    const end = () => {
      if (release === end) {
        release = undefined;
        leads = false;
      }
      waiting.abort();
      resolve(null);
    };
    release = end;
    const wait = async () => {
      try {
        await locks.request(
          name,
          { mode: "exclusive", signal: waiting.signal },
          async () => {
            if (release === end) {
              leads = true;
              failed = false;
              await held;
            }
          }
        );
      } catch (error) {
        if (waiting.signal.aborted) {
          return;
        }
        if (error instanceof DOMException && error.name === "SecurityError") {
          leads = true;
          return;
        }
        end();
        if (!failed) {
          failed = true;
          later(signal, retryTime, request);
        }
      }
    };
    void wait();
  };
  const leave = () => release?.();

  window.addEventListener("pagehide", leave, { signal });
  document.addEventListener("freeze", leave, { signal });
  document.addEventListener("resume", request, { signal });
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted) {
        request();
      }
    },
    { signal }
  );
  signal.addEventListener("abort", leave, { once: true });
  request();
  return { isLeader: () => leads };
};
export type Leader = ReturnType<typeof createLeader>;
