import { later } from "@ownside/core/client";

import type { App } from "./app.js";
import { isNarrow } from "./features.js";
import { keys } from "./storage.js";

const minute = 60_000;
const day = 24 * 60 * minute;
const lingerTime = 5 * minute;
const patience = 2000;
const experiment = "linear.task_AIEXP_9079.ai_agent_experiment";

/** The visitor wrote to a person or the assistant today. */
export const hasPending = ({ features, storage }: App) =>
  (Boolean(storage.get(keys.lastPendingLive)) || features.assistant()) &&
  Date.now() - Date.parse(storage.get(keys.lastPending) ?? "") < day;
/** The visitor waits for an answer to something that was sent today. */
export const awaitsAnswer = (app: App) =>
  hasPending(app) && (app.availability.online || app.features.assistant());

interface Handlers {
  close: () => void;
  onChange: () => void;
}
/** Close an open chat the way visitors expect, and decide how long it may stay. */
export const createWindowRules = (
  current: () => App,
  signal: AbortSignal,
  { close, onChange }: Handlers
) => {
  let used = false;
  let closedAt = -Infinity;
  let waited = false;
  let lock: (() => void) | undefined;
  const { account, chat } = current();
  const isOutside = (event: Event) =>
    !event.composedPath().includes(chat.host.element);
  const closesAnywhere =
    account.flag("chat-takes-more-real-estate") && account.decoration.isLarge;

  chat.host.element.addEventListener(
    "click",
    () => {
      used = true;
    },
    { signal }
  );
  const closeOutside = (event: Event) => {
    if (chat.isOpen && isOutside(event) && (closesAnywhere || used)) {
      used = false;
      close();
    }
  };
  for (const type of closesAnywhere ? ["click"] : ["mousedown", "touchstart"]) {
    document.addEventListener(type, closeOutside, { capture: true, signal });
  }
  window.addEventListener(
    "keydown",
    ({ key }) => {
      if (key === "Escape" && chat.isOpen) {
        close();
      }
    },
    { signal }
  );
  if (account.flag(experiment)) {
    later(signal, patience, () => {
      waited = true;
      onChange();
    });
  }
  const unlock = () => {
    lock?.();
    lock = undefined;
  };
  signal.addEventListener("abort", unlock, { once: true });
  return {
    /** The page waits for its experiment, or that left the chat out. */
    get isWithheld() {
      const chosen = current().settings.experiments.get("chat");
      return (
        account.flag(experiment) &&
        (chosen === undefined ? !waited : chosen !== true)
      );
    },
    /** The chat stays for a while after someone used it at closing time. */
    get lingers() {
      return chat.isOpen || Date.now() - closedAt < lingerTime;
    },
    onClosed() {
      unlock();
      if (!current().availability.online) {
        closedAt = Date.now();
        later(signal, lingerTime, onChange);
      }
    },
    /** The page behind a chat that fills the screen does not scroll. */
    onOpened() {
      if (!isNarrow() || lock) {
        return;
      }
      const root = document.documentElement;
      const { style } = root;
      const isStyled = root.hasAttribute("style");
      const before = style.overflow;
      style.overflow = "hidden";
      lock = () => {
        style.overflow = before;
        if (!isStyled && style.length === 0) {
          root.removeAttribute("style");
        }
      };
    },
  };
};
export type WindowRules = ReturnType<typeof createWindowRules>;
