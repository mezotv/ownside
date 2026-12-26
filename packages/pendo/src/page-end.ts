import type { Context } from "./context.js";

/** Tell features when the page goes to the background or away. */
export const watchPageEnd = ({ config, hub, signal }: Context) => {
  if (config.flag("preventUnloadListener") && "onpagehide" in window) {
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          hub.trigger("appHidden", null);
        }
      },
      { signal }
    );
    addEventListener("pagehide", () => hub.trigger("appUnloaded", null), {
      signal,
    });
    return;
  }
  addEventListener(
    "unload",
    () => {
      hub.trigger("appUnloaded", null);
      hub.trigger("appHidden", null);
    },
    { signal }
  );
};
