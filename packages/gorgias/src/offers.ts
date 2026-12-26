import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";

import type { App } from "./app.js";
import { conversationTime } from "./assistant-state.js";
import { isNarrow } from "./features.js";
import { pageContext } from "./shop-page.js";
import { keys } from "./storage.js";

const times = { late: 10_000, soon: 5000 };

/** People answered this visitor not long ago, so the assistant keeps quiet. */
export const answeredRecently = ({ storage }: App) => {
  const last = Date.parse(storage.get(keys.lastHuman) ?? "");
  const { outcome, timestamp } = fieldsOf(
    storage.getValue(keys.assistantOutcome)
  );
  return (
    Date.now() - last < conversationTime ||
    (textOf(outcome)?.startsWith("handover") === true &&
      Date.now() - (numberOf(timestamp) ?? 0) < conversationTime)
  );
};

const isEligiblePage = ({ account: { agent, flag } }: App) => {
  const others = flag("conversation-starters-on-other-pages");
  switch (pageContext()) {
    case "product": {
      return true;
    }
    case "home": {
      return others && agent.startersOnHome;
    }
    case "collection": {
      return others && agent.startersOnCollections;
    }
    default: {
      return false;
    }
  }
};

/** The theme shows the questions itself, inside its product page. */
const showsInPage = ({ account }: App) =>
  account.agent.startersInPage &&
  document.querySelector("#gorgias-spq-script") !== null;

/** Whether this page may suggest questions beside the launcher. */
export const offersStarters = (app: App) => {
  const { account, features, settings } = app;
  const { agent } = account;
  return (
    features.assistant() &&
    agent.scopes.includes("sales") &&
    features.sales() &&
    settings.starters &&
    !(agent.startersDesktopOnly && isNarrow()) &&
    !showsInPage(app) &&
    isEligiblePage(app)
  );
};

/** Whether the account offers an input outside of the chat. */
export const offersInput = ({ account, features }: App) => {
  const { agent } = account;
  return (
    agent.floatingInput &&
    features.assistant() &&
    features.sales() &&
    !(agent.floatingInputDesktopOnly && isNarrow())
  );
};

/** The waiting time that this visitor drew in a comparison of two times. */
export const drawnTime = ({ storage }: App) => {
  const time = Number(storage.get(keys.startersTime));
  return time === times.soon || time === times.late ? time : undefined;
};
/** How long a visitor reads the page before suggestions appear. */
export const appearanceTime = (app: App) => {
  if (
    pageContext() !== "product" ||
    !app.account.flag("conversation-starters-appearance-timeout")
  ) {
    return times.late;
  }
  const known = drawnTime(app);
  if (known !== undefined) {
    return known;
  }
  const time = Math.random() < 0.5 ? times.soon : times.late;
  app.storage.set(keys.startersTime, String(time));
  return time;
};

const hour = 60 * 60_000;
/** The service spells this name without the last letters of its prefix. */
export const inputLater = "gorgas.floating-chat-input-next-display-time";
/** Pauses of the input after the visitor closed or used it. */
export const pauses = { dismissed: 24 * hour, used: 72 * hour };
export const pauseInput = ({ signal }: App, time: number) => {
  if (!signal.aborted) {
    writeStorage(
      "localStorage",
      inputLater,
      new Date(Date.now() + time).toISOString()
    );
  }
};
export const isInputPaused = () =>
  Date.now() < (Date.parse(readStorage("localStorage", inputLater) ?? "") || 0);

const front = 10_000;
/** The page shows a dialog of its own in front of everything else. */
export const hasDialog = () =>
  [
    ...document.querySelectorAll(
      '[role=dialog],[class*="modal" i],[class*="popup" i],[class*="overlay" i]'
    ),
  ].some((node) => {
    const { height, width } = node.getBoundingClientRect();
    if (width <= 0 || height <= 0) {
      return false;
    }
    const { display, visibility, zIndex } = getComputedStyle(node);
    return (
      display !== "none" && visibility !== "hidden" && Number(zIndex) >= front
    );
  });
