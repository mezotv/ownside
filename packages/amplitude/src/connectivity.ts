import { later } from "@ownside/core/client";

import type { EventPlugin } from "./plugin.js";

/** Holds events back while the browser is offline. */
export const connectivityPlugin = (): EventPlugin => {
  let controller = new AbortController();
  return {
    name: "@amplitude/plugin-network-checker-browser",
    setup(settings, client) {
      controller = new AbortController();
      const { signal } = controller;
      settings.offline = !navigator.onLine;
      window.addEventListener(
        "online",
        () => {
          if (settings.offline !== false) {
            settings.offline = false;
            later(signal, settings.flushIntervalMillis, () => client.flush());
          }
        },
        { signal }
      );
      window.addEventListener(
        "offline",
        () => {
          settings.offline = true;
        },
        { signal }
      );
    },
    teardown: () => controller.abort(),
  };
};
