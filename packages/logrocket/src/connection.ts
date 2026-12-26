import { later } from "@ownside/core/client";

import type { Sink } from "./sink.js";

const names = new Map([
  ["2g", "TWOG"],
  ["3g", "THREEG"],
  ["4g", "FOURG"],
  ["slow-2g", "SLOW2G"],
]);
interface Connection extends EventTarget {
  effectiveType?: string;
}

/** Record whether the browser is online and how fast it says the network is. */
export const observeConnection = (add: Sink["add"], signal: AbortSignal) => {
  // SAFETY: Chromium offers this member, which is not part of the DOM types.
  const { connection } = navigator as Navigator & { connection?: Connection };
  let previous = "";
  const report = () => {
    const online = navigator.onLine;
    const speed = connection?.effectiveType;
    // The protocol has this spelling for browsers that do not tell.
    const known = speed ? (names.get(speed) ?? "UNKNOWN") : "UNKOWN";
    const effectiveType = online ? known : "NONE";
    const current = `${online}/${effectiveType}`;
    if (current !== previous) {
      previous = current;
      add("network.NetworkStatusEvent", () => ({ effectiveType, online }));
    }
  };
  later(signal, 0, report);
  connection?.addEventListener("change", report, { signal });
  window.addEventListener("online", report, { signal });
  window.addEventListener("offline", report, { signal });
};
