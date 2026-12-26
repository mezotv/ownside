import type { Host } from "./host.js";
import { recordOf } from "./values.js";
import type { Properties } from "./values.js";

interface PreloadedWindow extends Window {
  _POSTHOG_REMOTE_CONFIG?: Record<string, { config?: Properties }>;
}

/** Load the project's settings as data. A page can also supply them in advance. */
export const loadSettings = (
  host: Host,
  apply: (settings: Properties | undefined) => void,
  page: PreloadedWindow = window
) => {
  const { token } = host.config;
  const preloaded = page._POSTHOG_REMOTE_CONFIG?.[token]?.config;
  if (preloaded) {
    apply(preloaded);
    return;
  }
  host.send({
    batchKey: "remote_config",
    callback: ({ json }) => {
      apply(json ? recordOf(json) : undefined);
    },
    callbackOnDrop: true,
    method: "GET",
    url: host.router.url("assets", `/array/${token}/config`),
  });
};
