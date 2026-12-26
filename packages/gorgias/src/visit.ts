import { later } from "@ownside/core/client";

import { isNarrow } from "./features.js";
import type { Features } from "./features.js";
import type { Identity } from "./identity.js";
import type { GorgiasOptions } from "./options.js";
import type { Running } from "./runtime.js";
import { keys } from "./storage.js";

const minute = 60_000;
const reopenTime = 4 * 24 * 60 * minute;
const reconnectTime = 5 * minute;
/** Page code that waits for the chat gets its handlers in place first. */
export const patience = 300;

/** Count the visit once Gorgias Convert runs, now or after its bundle loaded. */
export const startVisit = (
  features: Features,
  identity: Identity,
  signal: AbortSignal
) => {
  let counted = false;
  const start = () => {
    if (!counted && features.convert()) {
      counted = true;
      identity.startVisit(signal);
    }
  };
  start();
  window.addEventListener("gorgias-convert-bundle-loaded", start, { signal });
};

/** Go where a link points, or where the visitor left the chat. */
export const land = (
  { app, open, showPage }: Running,
  { autoOpen = true }: GorgiasOptions
) => {
  const { account, chat, session, signal, storage } = app;
  const query = new URLSearchParams(window.location.search);
  const ageOf = (name: string) =>
    Date.now() - Date.parse(storage.get(name) ?? "") || Infinity;
  const linked = query.get("gs_open_chat");
  if (linked !== null && linked !== "false") {
    const page = query.get("gs_chat_page");
    const message = query.get("gs_chat_message");
    if (page === "chat" || page === "conversation" || page === "homepage") {
      showPage(page);
    }
    if (page === "chat") {
      // This link passes the home page on its way, where a journey begins.
      app.portal.journey();
    }
    if (message) {
      chat.composer.setValue(message);
    }
    later(signal, patience, () => {
      open();
      void app.availability.refresh();
    });
  } else if (
    autoOpen &&
    !account.preferences.disableAutoOpen &&
    !isNarrow() &&
    (app.availability.online || app.features.assistant()) &&
    app.offered &&
    ageOf(keys.opened) < reopenTime
  ) {
    later(signal, patience, open);
  } else if (ageOf(keys.lastActive) < reconnectTime) {
    void session.connect();
  }
};
