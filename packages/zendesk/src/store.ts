import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { ZendeskStorage } from "./options.js";
import { createId } from "./wire.js";

const visitLength = 15 * 60_000;
const unloadGrace = 30_000;
/** Kept while analytics are off, because the conversation needs them. */
const essential = new Set(["widgetOpen", "lastPlayedTimestamp"]);
const visitorNames = [
  "appUserId",
  "clientId",
  "conversationStartedAt",
  "email",
  "givenName",
  "sessionToken",
  "surname",
] as const;
export type VisitorName = (typeof visitorNames)[number];
type Area = "localStorage" | "sessionStorage";

export interface Visit {
  id: string;
  expiry: number;
  tabs: { count: number; expiry: number };
}
const visitOf = (text: string | null): Visit | undefined => {
  const { expiry, id, tabs } = parseFields(text) ?? {};
  const open = fieldsOf(tabs);
  const found = textOf(id);
  return found
    ? {
        expiry: numberOf(expiry) ?? 0,
        id: found,
        tabs: {
          count: numberOf(open.count) ?? 0,
          expiry: numberOf(open.expiry) ?? 0,
        },
      }
    : undefined;
};

const visitorKey = /^[\da-f]{20,}\.(?<name>\w+)$/u;
const visitorNameSet = new Set<string>(visitorNames);
/** Visitor records of all accounts that this page used. */
const visitorKeys = (area: Area, prefix: string) => {
  try {
    return Object.keys(globalThis[area]).filter(
      (key) =>
        key.startsWith(prefix) &&
        visitorNameSet.has(
          visitorKey.exec(key.slice(prefix.length))?.groups?.name ?? ""
        )
    );
  } catch {
    // The browser may deny access to storage.
    return [];
  }
};

/** Everything that the messenger keeps in the browser. */
export const createStore = (given: ZendeskStorage, namespace = "") => {
  const prefix = namespace ? `${namespace}_` : "";
  /** Values of a visitor who refused storage last as long as the page. */
  const memory = new Map<string, string>();
  let level = given;
  let area: Area = "localStorage";
  let integration = "";

  const read = (where: Area, name: string) =>
    memory.get(name) ?? readStorage(where, `${prefix}${name}`);
  const write = (where: Area, name: string, value: string | null) => {
    writeStorage(where, `${prefix}${name}`, value);
  };
  const readVisitor = (name: VisitorName) =>
    read(area, `${integration}.${name}`) ?? undefined;
  const writeVisitor = (name: VisitorName, value: string | undefined) => {
    const key = `${integration}.${name}`;
    memory.delete(key);
    // The client ID carries no history. The service needs the same one again.
    if (level === "none" && value !== undefined && name !== "clientId") {
      memory.set(key, value);
      return;
    }
    write(area, key, value ?? null);
  };
  const allowed = (name: string) =>
    level === "all" || (level === "functional" && essential.has(name));
  const readOwn = (name: string, where: Area = area) =>
    read(where, `ZD-${name}`) ?? undefined;
  const writeOwn = (
    name: string,
    value: string | undefined,
    where: Area = area
  ) => {
    if (value === undefined || allowed(name)) {
      write(where, `ZD-${name}`, value ?? null);
    }
  };

  let visitId: string | undefined;
  const saveVisit = (visit: Visit) => {
    writeOwn("suid", JSON.stringify(visit));
  };
  const visit = (): Visit => {
    const now = Date.now();
    const stored = visitOf(readOwn("suid") ?? null);
    const valid =
      stored &&
      stored.expiry > now &&
      (stored.tabs.count !== 0 || stored.tabs.expiry > now);
    const current = valid
      ? stored
      : {
          expiry: 0,
          id: visitId ?? createId(),
          tabs: { count: 1, expiry: 0 },
        };
    visitId = current.id;
    const next = { ...current, expiry: now + visitLength };
    saveVisit(next);
    return next;
  };

  const forgetAnalytics = () => {
    for (const where of ["localStorage", "sessionStorage"] as const) {
      for (const name of ["suid", "buid", "campaigns", "commerceSignals"]) {
        write(where, `ZD-${name}`, null);
      }
    }
  };
  return {
    get analytics() {
      return level === "all";
    },
    /** Remove everything that this package stored. */
    clear() {
      memory.clear();
      visitId = undefined;
      forgetAnalytics();
      const current = visitorNames.map(
        (name) => `${prefix}${integration}.${name}`
      );
      for (const where of ["localStorage", "sessionStorage"] as const) {
        for (const name of essential) {
          write(where, `ZD-${name}`, null);
        }
        for (const key of [...current, ...visitorKeys(where, prefix)]) {
          writeStorage(where, key, null);
        }
      }
    },
    /** One more tab shows the page. */
    enter() {
      const current = visit();
      const known = visitOf(readOwn("suid") ?? null);
      saveVisit({
        ...current,
        tabs: { count: (known?.tabs.count ?? 0) + 1, expiry: 0 },
      });
    },
    forgetVisitor(name: VisitorName) {
      write(area, `${integration}.${name}`, null);
      memory.delete(`${integration}.${name}`);
    },
    leave() {
      const current = visitOf(readOwn("suid") ?? null);
      if (current) {
        saveVisit({
          ...current,
          tabs: {
            count: Math.max(0, current.tabs.count - 1),
            expiry: Date.now() + unloadGrace,
          },
        });
      }
    },
    get level() {
      return level;
    },
    readOwn,
    readVisitor,
    setLevel(next: ZendeskStorage) {
      level = next;
      if (next !== "all") {
        forgetAnalytics();
      }
      if (next === "none") {
        for (const name of essential) {
          write("sessionStorage", `ZD-${name}`, null);
        }
      }
    },
    /** The account decides whether a conversation outlives the browser session. */
    use(integrationId: string, remember: boolean) {
      integration = integrationId;
      // The visit began before the account said where to keep it.
      visit();
      area = remember ? "localStorage" : "sessionStorage";
    },
    visit,
    writeOwn,
    writeVisitor,
  };
};
export type Store = ReturnType<typeof createStore>;

/** Read one of the package's own records. */
export const readRecord = (store: Store, name: string): Fields =>
  parseFields(store.readOwn(name)) ?? {};
