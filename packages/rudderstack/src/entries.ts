import { forgetCookie } from "@ownside/analytics-js/forget";
import { cookieEntries } from "@ownside/core/cookies";

import {
  cookieEngine,
  isUsable,
  topDomain,
  localEngine,
  memoryEngine,
  sessionEngine,
  whileActive,
} from "./engines.js";
import type { CookieSettings, Engine, StorageType } from "./engines.js";
import type { Logger } from "./logger.js";
import type { SessionInfo } from "./session.js";
import { isStorageType } from "./settings.js";
import { fieldsOf } from "./values.js";
import type { Fields, Value } from "./values.js";

/** What the SDK remembers about a visitor, with the key of each value. */
export const storageKeys = {
  anonymousId: "rl_anonymous_id",
  authToken: "rl_auth_token",
  groupId: "rl_group_id",
  groupTraits: "rl_group_trait",
  initialReferrer: "rl_page_init_referrer",
  initialReferringDomain: "rl_page_init_referring_domain",
  sessionInfo: "rl_session",
  userId: "rl_user_id",
  userTraits: "rl_trait",
} as const;
export type EntryName = keyof typeof storageKeys;
export const entryNames = [
  "userId",
  "userTraits",
  "anonymousId",
  "groupId",
  "groupTraits",
  "initialReferrer",
  "initialReferringDomain",
  "sessionInfo",
  "authToken",
] as const satisfies readonly EntryName[];

export interface Entries extends Record<EntryName, Value> {
  anonymousId: string;
  authToken: string | null;
  groupId: string;
  groupTraits: Fields;
  initialReferrer: string;
  initialReferringDomain: string;
  sessionInfo: SessionInfo;
  userId: string;
  userTraits: Fields;
}
export const emptyEntries = (): Entries => ({
  anonymousId: "",
  authToken: null,
  groupId: "",
  groupTraits: {},
  initialReferrer: "",
  initialReferringDomain: "",
  sessionInfo: {},
  userId: "",
  userTraits: {},
});

export type Strategy = "anonymousId" | "none" | "session";
type EntryTypes = Record<EntryName, StorageType | "none">;
const persistentTypes = [
  "cookieStorage",
  "localStorage",
  "sessionStorage",
] as const satisfies readonly StorageType[];
export { persistentTypes };

export const createEngines = (
  cookie: CookieSettings,
  sameDomainOnly: boolean,
  signal: AbortSignal
) => {
  const domain = topDomain();
  const settings: CookieSettings = {
    domain: domain ? `.${domain}` : undefined,
    maxage: 31_536_000_000,
    path: "/",
    samesite: "Lax",
    ...cookie,
  };
  if (sameDomainOnly) {
    settings.domain = undefined;
  }
  const engines = new Map<StorageType, Engine>([
    ["memoryStorage", memoryEngine()],
  ]);
  const add = (type: StorageType, probe: string, engine: Engine) => {
    if (isUsable(engine, probe)) {
      engines.set(type, whileActive(engine, signal));
    }
  };
  add("localStorage", "test_rudder_ls", localEngine());
  add("cookieStorage", "test_rudder_cookie", cookieEngine(settings));
  add("sessionStorage", "test_rudder_ss", sessionEngine());
  return { engines, settings };
};
const isVisitorKey = (key: string) => key.startsWith("rl_");
/** Delete everything that the SDK remembers about a visitor, on every domain. */
export const forgetVisitor = (cookie: CookieSettings) => {
  const { domain, path, samesite, secure } = cookie;
  // A cookie for another path is not visible here.
  const hidden = path ? Object.values(storageKeys) : [];
  const names = cookieEntries().map(([name]) => name);
  for (const name of new Set([...hidden, ...names.filter(isVisitorKey)])) {
    forgetCookie(name, {
      ...(domain && { domain }),
      ...(path && { path }),
      ...(samesite && { sameSite: samesite }),
      ...(secure && { secure }),
    });
  }
  for (const engine of [localEngine(), sessionEngine()]) {
    try {
      for (const key of engine.keys().filter(isVisitorKey)) {
        engine.remove(key);
      }
    } catch {
      // The browser can deny storage.
    }
  }
};
export type Engines = ReturnType<typeof createEngines>["engines"];

const available = (
  wanted: StorageType | "none",
  name: string,
  engines: Engines,
  logger: Logger
) => {
  if (wanted === "none" || engines.has(wanted)) {
    return wanted;
  }
  const type =
    wanted === "cookieStorage"
      ? (persistentTypes.find((item) => engines.has(item)) ?? "memoryStorage")
      : "memoryStorage";
  logger.warn(
    `StoreManager:: The storage type "${wanted}" is not available for entry "${name}". The SDK will initialize the entry with "${type}" storage type instead.`
  );
  return type;
};

/** Decide where each value goes. Before consent, a strategy limits the choice. */
export const chooseTypes = (
  storage: Fields,
  preConsent: { enabled: boolean; strategy: Strategy | undefined },
  engines: Engines,
  logger: Logger
): EntryTypes => {
  const { enabled, strategy } = preConsent;
  const fallback = enabled && !strategy ? "none" : "cookieStorage";
  const kept = { anonymousId: "anonymousId", session: "sessionInfo" };
  const choose = (name: EntryName) => {
    const blocked =
      enabled && strategy && (strategy === "none" || kept[strategy] !== name);
    const given = fieldsOf(fieldsOf(storage.entries)[name]).type;
    const wanted = given === undefined || given === null ? storage.type : given;
    return available(
      blocked ? "none" : (isStorageType(wanted) ?? fallback),
      name,
      engines,
      logger
    );
  };
  return {
    anonymousId: choose("anonymousId"),
    authToken: choose("authToken"),
    groupId: choose("groupId"),
    groupTraits: choose("groupTraits"),
    initialReferrer: choose("initialReferrer"),
    initialReferringDomain: choose("initialReferringDomain"),
    sessionInfo: choose("sessionInfo"),
    userId: choose("userId"),
    userTraits: choose("userTraits"),
  };
};
