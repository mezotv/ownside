import { readStorage, writeStorage } from "@ownside/core/storage";

import type { ChatState } from "./state.js";

const area = "sessionStorage";

/** Remember an open chat with an agent, so that it opens again on the next page. */
export const createResume = (
  handle: string,
  { enabled, state }: { enabled: boolean; state: ChatState }
) => {
  const names = {
    drawer: `ada_embed_cross_window_drawer_open_${handle}`,
    live: `ada_embed_cross_window_live_chat_${handle}`,
  };
  let saved = "";
  return {
    save() {
      const isLive = state.live || state.pending;
      const next = isLive ? `1${state.opened ? "1" : "0"}` : "";
      if (!enabled || next === saved) {
        return;
      }
      saved = next;
      writeStorage(area, names.live, isLive ? "1" : null);
      writeStorage(area, names.drawer, isLive && state.opened ? "1" : null);
    },
    wasOpen: () =>
      enabled &&
      readStorage(area, names.live) === "1" &&
      readStorage(area, names.drawer) === "1",
  };
};
