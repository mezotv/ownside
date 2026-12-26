import { readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Names that the original uses, so that a visitor keeps the conversation. */
const names = {
  aiConsent: "fcaacg",
  channel: "frontChatChannelToken",
  conversation: "fccid",
  ended: "fcce",
  privacy: "fcgdpr",
  user: "fcuid",
} as const;
export type KeptName = keyof typeof names;
const statusKey = "frontChat:status";
const progressKey = "frontChat:store";
const welcomeKey = "frontChat:wms";
const prefix = "frontChat:";
const startAnimation = "frontChat:hasPlayedStartAnimation";
const expired = "path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
const progressVersion = 4;

const storedKeys = () => {
  try {
    return Object.keys(globalThis.localStorage);
  } catch {
    // The browser denies access to storage, so nothing is stored.
    return [];
  }
};

/** Keeps the visitor in local storage, or only in memory. It stops writing after its lifetime. */
export const createRecord = (
  persistent: boolean,
  memory = new Map<string, string>(),
  lifetime?: AbortSignal
) => {
  const read = (key: string) =>
    persistent ? readStorage("localStorage", key) : (memory.get(key) ?? null);
  const write = (key: string, value: string | null) => {
    if (lifetime?.aborted) {
      return;
    }
    if (persistent) {
      writeStorage("localStorage", key, value);
    } else if (value === null) {
      memory.delete(key);
    } else {
      memory.set(key, value);
    }
  };
  const dropCookie = (name: KeptName) => {
    if (
      persistent &&
      !lifetime?.aborted &&
      readCookie(names[name]) !== undefined
    ) {
      writeCookie(names[name], "", expired);
    }
  };
  const status = () => parseFields(read(statusKey)) ?? {};
  const get = (name: KeptName) =>
    textOf(status()[names[name]]) ??
    (persistent ? readCookie(names[name]) : undefined);
  const remove = (...items: KeptName[]) => {
    const kept = status();
    for (const item of items) {
      Reflect.deleteProperty(kept, names[item]);
      dropCookie(item);
    }
    write(statusKey, JSON.stringify(kept));
  };
  const progress = () => parseFields(read(progressKey)) ?? {};
  const forget = (all: boolean) => {
    remove("channel", "user", "conversation");
    if (all) {
      remove("aiConsent", "ended", "privacy");
    }
    const keys = new Set([
      statusKey,
      progressKey,
      welcomeKey,
      startAnimation,
      ...(persistent ? storedKeys() : memory.keys()),
    ]);
    for (const key of keys) {
      if (key.startsWith(prefix) && (all || key !== startAnimation)) {
        write(key, null);
      }
    }
  };
  return {
    /** Forget the visitor and everything about the conversation. */
    clear: () => forget(false),
    /** Remove every trace, because the visitor no longer agrees. */
    erase: () => forget(true),
    get,
    greet: () => write(welcomeKey, "true"),
    get greeted() {
      return read(welcomeKey) === "true";
    },
    /** Forget the visitor of another account, but not that this browser saw a welcome message. */
    leave() {
      remove("channel", "user", "conversation");
      write(progressKey, null);
    },
    get played() {
      return read(startAnimation) === "true";
    },
    progress: (part: string): Fields =>
      fieldsOf(parseValue(textOf(progress()[part]))),
    remove,
    saveProgress(part: string, value: Value) {
      write(
        progressKey,
        JSON.stringify({
          ...progress(),
          _persist: JSON.stringify({
            rehydrated: true,
            version: progressVersion,
          }),
          [part]: JSON.stringify(value),
        })
      );
    },
    set(name: KeptName, value: string) {
      write(statusKey, JSON.stringify({ ...status(), [names[name]]: value }));
      dropCookie(name);
    },
    setPlayed: () => write(startAnimation, "true"),
    statusKey,
  };
};
export type VisitorRecord = ReturnType<typeof createRecord>;
