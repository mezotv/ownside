import type { Hub } from "./hub.js";
import { patch } from "./patch.js";

/** Report every change of the page address before the page's own call runs. */
export const watchHistory = (
  hub: Hub,
  handler: (signal: { from: string | undefined; to: string }) => void
) => {
  hub.topics.subscribe("history", handler);
  hub.topics.once("history", () => {
    let last: string | undefined;
    const move = (to: string) => {
      const from = last;
      last = to;
      if (from !== to) {
        hub.topics.publish("history", { from, to });
      }
    };
    window.addEventListener("popstate", () => move(location.href), {
      signal: hub.signal,
    });
    for (const method of ["pushState", "replaceState"] as const) {
      patch(
        hub,
        history,
        method,
        (original) =>
          function navigate(this: History, ...args) {
            const { 2: url } = args;
            if (url) {
              move(
                URL.parse(String(url), location.origin)?.href ?? String(url)
              );
            }
            original.apply(this, args);
          }
      );
    }
  });
};
