import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { debug, LEVEL } from "./debug.js";
import { NAMES } from "./names.js";

const endpoint = "https://sentinel.api.useinsider.com/log.png?";

/** Report errors the way Insider does: one image request for each. */
export const createReporter = (
  signal: AbortSignal,
  options: { enabled: boolean; shown: () => string[] }
) => {
  let found = false;
  const send = (query: string) => {
    let disabled = false;
    try {
      disabled = localStorage.getItem(NAMES.disableSentinel) !== null;
    } catch {
      // Storage can be blocked.
    }
    if (options.enabled && !disabled && !signal.aborted) {
      new Image().src = endpoint + query;
    }
  };
  const announce = () => {
    later(signal, 1000, () =>
      debug(
        "%cError bag populated. Please, check.",
        LEVEL.warning,
        "color: red; font-size: 18px;"
      )
    );
  };
  const reporter = {
    get found() {
      return found;
    },
    /** Send a report that has a name of its own. */
    pixel(name: string, text: string) {
      send(`${name}=${encodeURIComponent(text)}`);
    },
    report(error: Error, details: Fields = {}) {
      found = true;
      const shown = options.shown().slice(-20).join(",");
      const additional = {
        ...details,
        ...(shown && { shownCampaigns: shown }),
      };
      send(
        `s=${encodeURIComponent(error.stack ?? error.message)}&path=${encodeURIComponent(location.pathname.slice(0, 200))}${
          Object.keys(additional).length > 0
            ? `&additional=${encodeURIComponent(JSON.stringify(additional))}`
            : ""
        }`
      );
      announce();
    },
  };
  return reporter;
};
export type Reporter = ReturnType<typeof createReporter>;
