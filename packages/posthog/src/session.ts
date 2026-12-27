import { readStorage, writeStorage } from "@ownside/core/storage";

import { sessionBackend, isUsable } from "./backends.js";
import { createId, idTime } from "./identifiers.js";
import type { Config } from "./options.js";
import type { Persistence } from "./persistence.js";
import { stored } from "./property-names.js";
import { clamp, listOf, numberOf, parseJson, textOf } from "./values.js";

const day = 86_400_000;
const writeInterval = 5000;

export interface SessionChange {
  noSessionId: boolean;
  activityTimeout: boolean;
  sessionPastMaximumLength: boolean;
  crossTabAdoption: boolean;
}
export interface SessionState {
  sessionId: string;
  windowId: string;
  sessionStartTimestamp: number;
  lastActivityTimestamp: number;
  changeReason?: SessionChange;
}
export type SessionListener = (
  sessionId: string,
  windowId: string,
  change?: SessionChange
) => void;

export const isReload = (event: Event) =>
  event instanceof PageSwapEvent &&
  event.activation?.navigationType === "reload";

export const startsNewVisit = (change: SessionChange | undefined) =>
  Boolean(
    change?.noSessionId ||
    change?.activityTimeout ||
    change?.sessionPastMaximumLength ||
    change?.crossTabAdoption
  );

type Named = Pick<Config, "persistence_name" | "token">;
const windowKeys = ({ persistence_name: name, token }: Named) => ({
  tab: `ph_${name || token}_primary_window_exists`,
  window: `ph_${name || token}_window_id`,
});
export const forgetWindow = (config: Named) => {
  for (const key of Object.values(windowKeys(config))) {
    writeStorage("sessionStorage", key, null);
  }
};

/** Track one visit across tabs, and one window ID for this tab. */
export class Session {
  readonly timeout: number;
  readonly #config: Config;
  readonly #store: Persistence;
  readonly #beforeReload: () => void;
  readonly #controller = new AbortController();
  readonly #listeners = new Set<SessionListener>();
  readonly #idleListeners = new Set<(id: string | undefined) => void>();
  readonly #windowKey: string;
  readonly #tabKey: string;
  #id: string | undefined;
  #windowId: string | undefined;
  #start: number | undefined;
  #activity: number | undefined;
  #written: number | undefined;
  #synced: number | undefined;
  #bootstrap: { id: string; start: number } | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(config: Config, store: Persistence, beforeReload: () => void) {
    this.#beforeReload = beforeReload;
    this.#config = config;
    this.#store = store;
    this.timeout =
      clamp(config.session_idle_timeout_seconds || 1800, 60, 36_000) * 1000;
    store.register({ $configured_session_timeout_ms: this.timeout });
    ({ tab: this.#tabKey, window: this.#windowKey } = windowKeys(config));
    this.#watchIdle();
    if (this.#keepsWindow) {
      const saved = textOf(
        parseJson(readStorage("sessionStorage", this.#windowKey))
      );
      // A duplicated tab copies this marker, so it must start with its own window ID.
      if (saved && !readStorage("sessionStorage", this.#tabKey)) {
        this.#windowId = saved;
      } else {
        writeStorage("sessionStorage", this.#windowKey, null);
      }
      writeStorage("sessionStorage", this.#tabKey, "true");
    } else if (this.#readsWindow) {
      this.#windowId = textOf(
        parseJson(readStorage("sessionStorage", this.#windowKey))
      );
    }
    if (config.bootstrap.sessionID) {
      this.bootstrap(config.bootstrap.sessionID);
    }
    this.#observeUnload();
  }

  get #keepsWindow() {
    return (
      this.#config.persistence !== "memory" &&
      !this.#store.disabled &&
      isUsable(sessionBackend)
    );
  }

  /** Before the visitor decides, this tab continues its window without a change to storage. */
  get #readsWindow() {
    return (
      this.#store.held &&
      this.#config.persistence !== "memory" &&
      this.#config.cookieless_mode !== "always" &&
      !readStorage("sessionStorage", this.#tabKey)
    );
  }

  #observeUnload() {
    const { signal } = this.#controller;
    const leave = (event: Event) => {
      if (event.type === "pageswap" && !isReload(event)) {
        return;
      }
      this.#writeActivity();
      if (this.#keepsWindow) {
        writeStorage("sessionStorage", this.#tabKey, null);
      }
    };
    window.addEventListener("pageswap", leave, { signal });
    window.addEventListener("beforeunload", leave, { signal });
  }

  onChange(listener: SessionListener) {
    this.#listeners.add(listener);
    if (this.#id) {
      listener(this.#id, this.#windowId ?? "");
    }
    return () => {
      this.#listeners.delete(listener);
    };
  }
  /** Report that the visitor stayed idle for so long that the session was dropped. */
  onIdleReset(listener: (id: string | undefined) => void) {
    this.#idleListeners.add(listener);
    return () => {
      this.#idleListeners.delete(listener);
    };
  }

  #read() {
    const [activity, id, start] = listOf(this.#store.get(stored.sessionId));
    const time = numberOf(activity);
    return { activity: time, id: textOf(id), start: numberOf(start) ?? time };
  }
  #latest(activity = this.#read().activity) {
    return Math.max(activity ?? 0, this.#activity ?? 0);
  }
  #isIdle(now: number, last: number) {
    return Math.abs(now - last) > this.timeout;
  }
  #refresh() {
    // Flushing a pending rate limit writes the whole record, including the session.
    this.#store.refresh(stored.sessionId);
    if (this.#config.persistence_save_debounce_ms <= 0) {
      this.#beforeReload();
      this.#store.load();
    }
  }
  #isIdleEverywhere(now: number) {
    this.#refresh();
    return this.#isIdle(now, this.#latest());
  }

  #remember(id: string, activity: number, start: number) {
    const moved = activity !== this.#activity;
    const same = id === this.#id && start === this.#start;
    this.#id = id;
    this.#activity = activity;
    this.#start = start;
    const recent =
      this.#written !== undefined &&
      activity !== undefined &&
      Math.abs(activity - this.#written) < writeInterval;
    if (same && (!moved || recent)) {
      return;
    }
    this.#written = activity;
    this.#store.register({
      [stored.sessionId]: [activity ?? null, id ?? null, start ?? null],
    });
  }
  /** Save activity that was held back to limit writes. */
  #writeActivity() {
    if (this.#activity === undefined || this.#activity === this.#written) {
      return;
    }
    this.#refresh();
    const { activity, id, start } = this.#read();
    if (
      id === this.#id &&
      start === this.#start &&
      this.#activity > (activity ?? 0)
    ) {
      this.#written = this.#activity;
      this.#store.register({
        [stored.sessionId]: [this.#activity, id ?? null, start ?? null],
      });
      this.#store.flush();
    }
  }

  #watchIdle() {
    if (this.#controller.signal.aborted) {
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (!this.#isIdleEverywhere(Date.now())) {
        this.#watchIdle();
        return;
      }
      const id = this.#id;
      this.reset();
      for (const listener of this.#idleListeners) {
        listener(id);
      }
    }, 1.1 * this.timeout);
  }

  /** Continue a session that a server or another domain started. */
  bootstrap(id: string, pending = false) {
    const start = idTime(id);
    if (start === undefined || start > Date.now() + 60_000) {
      return false;
    }
    if (pending) {
      this.#bootstrap = { id, start };
    } else {
      this.#remember(id, Date.now(), start);
    }
    return true;
  }

  reset() {
    this.#written = undefined;
    this.#bootstrap = undefined;
    clearTimeout(this.#timer);
    this.#activity = undefined;
    this.#id = undefined;
    this.#start = undefined;
    this.#store.register({ [stored.sessionId]: [null, null, null] });
  }

  /** Read the current IDs without changing or renewing them. */
  peek() {
    const { activity, id } = this.#read();
    const now = Date.now();
    if (
      !this.#bootstrap &&
      this.#windowId &&
      this.#id &&
      id === this.#id &&
      this.#start !== undefined &&
      Math.abs(now - this.#start) <= day &&
      !this.#isIdle(now, this.#latest(activity ?? 0))
    ) {
      return { sessionId: this.#id, windowId: this.#windowId };
    }
  }

  #sync(now: number, alreadySynced: boolean) {
    const due =
      this.#synced === undefined ||
      this.#synced > now ||
      now - this.#synced >= 1000;
    if (alreadySynced || due) {
      if (!alreadySynced) {
        this.#store.syncCookie();
      }
      this.#synced = now;
    }
  }
  #storedWindow() {
    if (this.#windowId || !this.#keepsWindow) {
      return this.#windowId;
    }
    return textOf(parseJson(readStorage("sessionStorage", this.#windowKey)));
  }
  #setWindow(id: string) {
    if (id === this.#windowId) {
      return;
    }
    this.#windowId = id;
    if (this.#keepsWindow) {
      writeStorage("sessionStorage", this.#windowKey, JSON.stringify(id));
    }
  }

  /** Forget this tab's window. The next check gives it a new ID. */
  renewWindow() {
    this.#windowId = undefined;
  }
  /** Store this tab's window once storage is allowed. */
  saveWindow() {
    if (!this.#keepsWindow) {
      return;
    }
    writeStorage("sessionStorage", this.#tabKey, "true");
    if (this.#windowId) {
      writeStorage(
        "sessionStorage",
        this.#windowKey,
        JSON.stringify(this.#windowId)
      );
    }
  }

  /**
   * Return the current session, and start a new one after 30 idle minutes or a day.
   * A passive check, such as one for a background event, does not count as activity.
   */
  check(passive = false, time?: number, alreadySynced = false): SessionState {
    const now = time ?? Date.now();
    const previous = this.#id;
    this.#sync(now, alreadySynced);
    const seen = this.#read().id;
    const latest = this.#latest();
    const reasons = this.#expiry(now, latest, passive);
    const current = this.#read();
    const expired = Session.#isExpired(reasons);
    const next = expired
      ? this.#begin(now)
      : { ...current, windowId: undefined };
    reasons.crossTabAdoption =
      !expired &&
      ((previous !== undefined && seen !== previous) || current.id !== seen);
    const savedWindow = expired ? undefined : this.#storedWindow();
    const windowId = savedWindow ?? next.windowId ?? createId();
    const sessionId = next.id ?? "";
    const began = next.start || Date.now();
    const quiet = passive && !reasons.sessionPastMaximumLength && latest > 0;
    this.#setWindow(windowId);
    this.#remember(sessionId, quiet ? latest : now, began);
    if (!passive) {
      this.#watchIdle();
    }
    const state: SessionState = {
      lastActivityTimestamp: latest,
      sessionId,
      sessionStartTimestamp: began,
      windowId,
    };
    if (expired || reasons.crossTabAdoption || !savedWindow) {
      state.changeReason = reasons;
      this.#announce(state);
    }
    return state;
  }
  static #isExpired(reasons: SessionChange) {
    return (
      reasons.noSessionId ||
      reasons.activityTimeout ||
      reasons.sessionPastMaximumLength
    );
  }

  #expiry(now: number, latest: number, passive: boolean): SessionChange {
    const { id, start } = this.#read();
    const waiting = this.#bootstrap;
    const began = waiting?.start ?? start;
    const early = waiting !== undefined && waiting.start > now + 60_000;
    const missing = !id || waiting !== undefined;
    const idle =
      !missing &&
      !passive &&
      this.#isIdle(now, latest) &&
      this.#isIdleEverywhere(now);
    return {
      activityTimeout: idle,
      crossTabAdoption: false,
      noSessionId: missing || !this.#read().id,
      sessionPastMaximumLength:
        early || Boolean(began && Math.abs(now - began) > day),
    };
  }
  #begin(now: number) {
    const waiting = this.#bootstrap;
    this.#bootstrap = undefined;
    const usable =
      waiting && waiting.start <= now + 60_000 && now - waiting.start <= day;
    return {
      id: usable ? waiting.id : createId(),
      start: usable ? waiting.start : now,
      windowId: createId(),
    };
  }
  #announce({ changeReason, sessionId, windowId }: SessionState) {
    const listeners = [...this.#listeners];
    for (const listener of listeners) {
      listener(sessionId, windowId, changeReason);
    }
  }

  dispose() {
    this.#writeActivity();
    clearTimeout(this.#timer);
    this.#controller.abort();
    this.#listeners.clear();
    this.#idleListeners.clear();
  }
}
