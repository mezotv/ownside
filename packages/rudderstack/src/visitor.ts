import { openAny } from "./cipher.js";
import type { Cipher } from "./cipher.js";
import { memoryEngine } from "./engines.js";
import type { Engine, StorageType } from "./engines.js";
import {
  emptyEntries,
  entryNames,
  persistentTypes,
  storageKeys,
} from "./entries.js";
import type { Engines, Entries, EntryName, chooseTypes } from "./entries.js";
import { anonymousIdFromLinker } from "./linker.js";
import { errorOf } from "./logger.js";
import type { ErrorReport, Logger } from "./logger.js";
import { readReferrer, referringDomain } from "./page.js";
import type { CookieService } from "./server-cookies.js";
import {
  countEvent,
  currentId,
  manualSession,
  parseSession,
  restartSession,
  resumeSession,
} from "./session.js";
import type { IsActive } from "./settings.js";
import { Store } from "./store.js";
import {
  fieldsOf,
  hasFields,
  isFields,
  isFlag,
  isPresent,
  isText,
  merge,
  textOf,
} from "./values.js";
import type { Fields, Value } from "./values.js";

export interface VisitorSetup {
  cipher: Cipher;
  cookies: ((store: Store, visitor: Visitor) => CookieService) | undefined;
  engines: Engines;
  isActive: IsActive;
  logger: Logger;
  migrate: boolean;
  options: Fields;
  report: ErrorReport;
  types: ReturnType<typeof chooseTypes>;
}

const resetByDefault: Record<EntryName, boolean> = {
  anonymousId: false,
  authToken: true,
  groupId: true,
  groupTraits: true,
  initialReferrer: false,
  initialReferringDomain: false,
  sessionInfo: true,
  userId: true,
  userTraits: true,
};

/** The identity and the session of a visitor, and where they are stored. */
export class Visitor {
  readonly #changed = new Set<EntryName>();
  readonly #cookies: CookieService | undefined;
  #depth = 0;
  readonly #setup: VisitorSetup;
  readonly #stores = new Map<StorageType, Store>();
  /** The last value of each entry that reached storage. */
  readonly #synced = new Map<EntryName, Value>();
  #types: ReturnType<typeof chooseTypes>;
  readonly #values = emptyEntries();

  constructor(setup: VisitorSetup) {
    this.#setup = setup;
    this.#types = setup.types;
    for (const [type, engine] of setup.engines) {
      this.#stores.set(type, this.#createStore(engine));
    }
    const cookieStore = this.#stores.get("cookieStorage");
    this.#cookies = cookieStore && setup.cookies?.(cookieStore, this);
    this.#read();
    this.#saveAll();
  }

  /** No value is stored, so events must not connect to each other. */
  get isAnonymous() {
    return entryNames.every((name) => this.#types[name] === "none");
  }
  value<Name extends EntryName>(name: Name): Entries[Name] {
    return this.#values[name];
  }
  isStored(name: EntryName) {
    return this.#types[name] !== "none";
  }

  /** Store changes after the task instead of one by one. */
  together(task: () => void) {
    this.#depth += 1;
    try {
      task();
    } finally {
      this.#depth -= 1;
      if (this.#depth === 0) {
        const changed = [...this.#changed];
        this.#changed.clear();
        for (const name of changed) {
          this.#save(name);
        }
      }
    }
  }

  /** Apply another choice of storage after the visitor decided about consent. */
  move(types: ReturnType<typeof chooseTypes>) {
    this.#types = types;
    this.#saveAll();
    this.#read();
  }

  setUserId(value: Value) {
    this.#set("userId", this.isStored("userId") ? (textOf(value) ?? "") : "");
  }
  setUserTraits(value: Value) {
    this.#set("userTraits", this.#merged("userTraits", value));
  }
  setGroupId(value: Value) {
    this.#set("groupId", this.isStored("groupId") ? (textOf(value) ?? "") : "");
  }
  setGroupTraits(value: Value) {
    this.#set("groupTraits", this.#merged("groupTraits", value));
  }
  setAuthToken(value: Value) {
    const token = this.isStored("authToken") ? textOf(value) : undefined;
    this.#set("authToken", token || null);
  }
  setAnonymousId(value?: Value, linker?: Value) {
    if (!this.isStored("anonymousId")) {
      this.#set("anonymousId", "");
      return;
    }
    let id = textOf(value);
    if (!id && isText(linker) && linker) {
      id = this.#setup.isActive("GoogleLinker")
        ? anonymousIdFromLinker(linker)
        : undefined;
    }
    this.#set("anonymousId", id || crypto.randomUUID());
  }
  anonymousId(options?: Value) {
    if (this.isStored("anonymousId")) {
      const known =
        this.#values.anonymousId || textOf(this.#stored("anonymousId"));
      this.#set(
        "anonymousId",
        known || this.#capture(options) || crypto.randomUUID()
      );
    }
    return this.#values.anonymousId;
  }

  sessionId() {
    return currentId(parseSession(this.#latest("sessionInfo")));
  }
  countEvent() {
    this.#set(
      "sessionInfo",
      countEvent(parseSession(this.#latest("sessionInfo")))
    );
  }
  startSession(id?: Value) {
    this.#set("sessionInfo", manualSession(id, this.#setup.logger));
  }
  endSession() {
    this.#set("sessionInfo", {});
  }

  /** True also replaces the anonymous ID. A record names single entries. */
  reset(given: Value) {
    const chosen = { ...resetByDefault };
    if (isFlag(given)) {
      chosen.anonymousId = given;
    }
    const { entries } = fieldsOf(given);
    for (const name of entryNames) {
      const choice = fieldsOf(entries)[name];
      if (isFlag(choice)) {
        chosen[name] = choice;
      }
    }
    this.together(() => {
      const empty = emptyEntries();
      for (const name of entryNames.filter((entry) => chosen[entry])) {
        if (name === "anonymousId") {
          this.setAnonymousId();
        } else if (name === "sessionInfo") {
          this.#set(name, restartSession(this.#values.sessionInfo));
        } else {
          this.#set(name, empty[name]);
        }
      }
    });
  }

  /** Remove everything that the SDK stored about the visitor. */
  forget() {
    for (const store of this.#stores.values()) {
      for (const key of Object.values(storageKeys)) {
        store.remove(key);
      }
    }
  }

  #createStore(engine: Engine) {
    return new Store(engine, this.#setup.report, this.#setup.cipher);
  }
  #storeOf(name: EntryName) {
    const type = this.#types[name];
    return type === "none" ? undefined : this.#stores.get(type);
  }

  #set<Name extends EntryName>(name: Name, value: Entries[Name]) {
    this.#values[name] = value;
    if (this.#depth > 0) {
      this.#changed.add(name);
    } else {
      this.#save(name);
    }
  }
  #merged(name: "groupTraits" | "userTraits", value: Value): Fields {
    return this.isStored(name) && isFields(value)
      ? merge(this.#values[name], value)
      : {};
  }

  #saveAll() {
    this.together(() => {
      for (const name of entryNames) {
        this.#changed.add(name);
      }
    });
  }
  #save(name: EntryName) {
    const value: Value = this.#values[name];
    this.#synced.set(name, value);
    const store = this.#storeOf(name);
    if (!store) {
      return;
    }
    if (!(isText(value) && value) && !hasFields(value)) {
      store.remove(storageKeys[name]);
    } else if (this.#cookies && this.#types[name] === "cookieStorage") {
      this.#cookies.save(name);
    } else if (!store.set(storageKeys[name], value)) {
      this.#leaveFull(this.#types[name], store);
      this.#storeOf(name)?.set(storageKeys[name], value);
    }
  }
  /** Keep the values in memory once a storage is full. */
  #leaveFull(type: StorageType | "none", full: Store) {
    if (type === "none") {
      return;
    }
    this.#setup.logger.warn(
      "Store:: The storage is either full or unavailable, so the data will not be persisted. Switching to in-memory storage."
    );
    const store = this.#createStore(memoryEngine());
    for (const key of Object.values(storageKeys)) {
      const value = full.get(key);
      if (value !== null) {
        store.set(key, value);
      }
    }
    this.#stores.set(type, store);
  }

  /** Another tab can change the storage, so it wins over an unchanged value. */
  #latest(name: EntryName): Value {
    const value: Value = this.#values[name];
    const isNewer =
      this.isStored(name) &&
      this.#synced.has(name) &&
      this.#synced.get(name) !== value;
    return isNewer || this.#cookies?.isBusy(name) ? value : this.#stored(name);
  }
  #stored(name: EntryName): Value {
    const store = this.#storeOf(name);
    if (!store) {
      return null;
    }
    this.#migrate(store, name);
    return store.get(storageKeys[name]);
  }

  /** Rewrite a value of an older SDK version in the current format. */
  #migrate(store: Store, name: EntryName) {
    if (!this.#setup.migrate) {
      return;
    }
    const key = storageKeys[name];
    try {
      const raw = store.engine.get(key);
      const value = isText(raw) && raw ? openAny(raw) : undefined;
      if (isPresent(value)) {
        store.set(key, value);
      }
    } catch (error) {
      this.#setup.report(
        "StorageMigratorPlugin",
        `Failed to retrieve or parse data for "${key}" from storage`,
        errorOf(error)
      );
    }
  }
  /** Bring a value along when its storage type changed since the last visit. */
  #collect(name: EntryName) {
    const chosen = this.#storeOf(name);
    if (!chosen) {
      return;
    }
    const key = storageKeys[name];
    for (const type of persistentTypes) {
      const store = this.#stores.get(type);
      if (store && type !== this.#types[name]) {
        const value = store.get(key);
        if (isPresent(value) && value !== "") {
          chosen.set(key, value);
        }
        store.remove(key);
      }
    }
  }

  #read() {
    const { logger, options } = this.#setup;
    for (const name of entryNames) {
      for (const type of persistentTypes) {
        const store = this.#stores.get(type);
        if (store) {
          this.#migrate(store, name);
        }
      }
    }
    for (const name of entryNames) {
      this.#collect(name);
    }
    this.setUserId(this.#latest("userId"));
    this.setUserTraits(this.#latest("userTraits"));
    this.setGroupId(this.#latest("groupId"));
    this.setGroupTraits(this.#latest("groupTraits"));
    const cookie = textOf(options.externalAnonymousIdCookieName);
    const external =
      cookie === undefined
        ? undefined
        : textOf(this.#setup.engines.get("cookieStorage")?.get(cookie));
    this.setAnonymousId(
      external ?? this.anonymousId(options.anonymousIdOptions)
    );
    this.setAuthToken(this.#latest("authToken"));
    this.#readReferrer();
    this.#set(
      "sessionInfo",
      this.isStored("sessionInfo")
        ? resumeSession(
            parseSession(this.#latest("sessionInfo")),
            fieldsOf(options.sessions),
            logger
          )
        : {}
    );
  }
  #readReferrer() {
    const known = textOf(this.#latest("initialReferrer"));
    const domain = textOf(this.#latest("initialReferringDomain"));
    const referrer = known || readReferrer();
    const keep = (name: "initialReferrer" | "initialReferringDomain") =>
      this.isStored(name);
    this.#set("initialReferrer", keep("initialReferrer") ? referrer : "");
    this.#set(
      "initialReferringDomain",
      keep("initialReferringDomain")
        ? (known && domain) || referringDomain(referrer)
        : ""
    );
  }
  /** Take over the anonymous ID of another analytics SDK. */
  #capture(options: Value) {
    const { enabled, source } = fieldsOf(fieldsOf(options).autoCapture);
    if (
      !enabled ||
      !isText(source) ||
      source.toLowerCase() !== "segment" ||
      !this.#setup.isActive("ExternalAnonymousId")
    ) {
      return;
    }
    const key = "ajs_anonymous_id";
    const { engines } = this.#setup;
    return (
      textOf(engines.get("localStorage")?.get(key)) ||
      textOf(engines.get("cookieStorage")?.get(key))
    );
  }
}
