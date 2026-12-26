import { randomId } from "@ownside/core/crypto";

import { forgetCookie } from "./forget.js";
import { createStores, LayeredStorage } from "./stores.js";
import type { CookieOptions, StoreName } from "./stores.js";
import { fieldsOf, isFields, isText, textOf } from "./values.js";
import type { Fields } from "./values.js";

export type Id = string | null | undefined;
export interface IdentityOptions {
  cookie?: { key?: string; oldKey?: string };
  /** Keep nothing, not even in memory. */
  disable?: boolean;
  localStorage?: { key: string };
  localStorageFallbackDisabled?: boolean;
  persist?: boolean;
  storage?: { stores: StoreName[] };
}
/** The storage names and precedence rule that one vendor uses. */
export interface IdentityKeys {
  /** Groups have no anonymous identifier. */
  anonymous?: string;
  id: string;
  /** Older cookies that hold a user record and an "anonymous----user" pair. */
  legacy?: { pair: string; user: string };
  traits: string;
}
export interface IdentityRules {
  /** Let a cookie override the other stores for the anonymous identifier. */
  cookieWins?: boolean;
  /** Take over an identifier that another library left in the same stores. */
  adoptAnonymousId?: (stores: LayeredStorage) => Id;
  /** Ends access to the browser's storage. */
  signal?: AbortSignal;
  /** Clear what a vendor stores next to the identifiers. */
  onReset?: () => void;
  /** An identifier was created, adopted or cleared. */
  onStored?: (change: "cleared" | "stored") => void;
}

const every: StoreName[] = ["localStorage", "cookie", "memory"];
interface StorageLimits {
  allowed?: (name: StoreName) => boolean;
  /** Ends access to the browser's storage. */
  signal?: AbortSignal | undefined;
}
/** The stores that the options allow. Vendors keep related records in them too. */
export const identityStorage = (
  options: IdentityOptions,
  cookie: CookieOptions | undefined,
  { allowed = () => true, signal }: StorageLimits = {}
) => {
  if (options.disable) {
    return new LayeredStorage([]);
  }
  if (options.persist === false) {
    return new LayeredStorage(createStores(["memory"]), signal);
  }
  const names = (options.storage?.stores ?? every).filter(
    (name) =>
      allowed(name) &&
      !(options.localStorageFallbackDisabled && name === "localStorage")
  );
  return new LayeredStorage(createStores(names, cookie), signal);
};

/** A stored identifier with traits. Users and groups share this behavior. */
export class Identity {
  readonly options: IdentityOptions;
  readonly #cookie: CookieOptions | undefined;
  readonly #ids: LayeredStorage;
  readonly #keys: IdentityKeys;
  readonly #legacy: LayeredStorage;
  readonly #rules: IdentityRules;
  readonly #traits: LayeredStorage;

  constructor(
    keys: IdentityKeys,
    options: IdentityOptions = {},
    cookie?: CookieOptions,
    rules: IdentityRules = {}
  ) {
    this.options = options;
    this.#cookie = cookie;
    this.#rules = rules;
    this.#keys = {
      ...keys,
      id: options.cookie?.key ?? keys.id,
      traits: options.localStorage?.key ?? keys.traits,
    };
    const { signal } = rules;
    this.#ids = identityStorage(options, cookie, { signal });
    this.#legacy = identityStorage(options, cookie, {
      allowed: (name) => name === "cookie",
      signal,
    });
    this.#traits = identityStorage(options, cookie, {
      allowed: (name) => name !== "cookie",
      signal,
    });
    const previous = keys.legacy && this.#legacy.get(keys.legacy.user);
    if (isFields(previous)) {
      if (isText(previous.id) && previous.id) {
        this.id(previous.id);
      }
      if (isFields(previous.traits)) {
        this.traits(previous.traits);
      }
    }
  }

  readonly id = (id?: Id): Id => {
    if (this.options.disable) {
      return null;
    }
    const { id: key, legacy } = this.#keys;
    const previous = this.#ids.getAndSync(key);
    if (id !== undefined) {
      this.#ids.set(key, id);
      if (id === null) {
        this.#rules.onStored?.("cleared");
      } else if (id !== previous) {
        if (previous !== null) {
          this.anonymousId(null);
        }
        this.#rules.onStored?.("stored");
      }
    }
    const current = textOf(this.#ids.getAndSync(key));
    if (current) {
      return current;
    }
    const old = legacy && this.#legacy.get(legacy.user);
    return textOf(isFields(old) ? old.id : old) ?? null;
  };

  readonly anonymousId = (id?: Id): Id => {
    const { anonymous } = this.#keys;
    if (!anonymous) {
      return undefined;
    }
    if (this.options.disable) {
      return null;
    }
    if (id === undefined) {
      const current = this.#readAnonymous(anonymous);
      if (current) {
        return current;
      }
    }
    this.#ids.set(anonymous, id === undefined ? randomId() : id);
    this.#rules.onStored?.(id === null ? "cleared" : "stored");
    return this.#storedAnonymous(anonymous);
  };

  readonly traits = (traits?: Fields | null): Fields | undefined => {
    if (this.options.disable) {
      return undefined;
    }
    if (traits !== undefined) {
      this.#traits.set(this.#keys.traits, traits ?? {});
    }
    return fieldsOf(this.#traits.get(this.#keys.traits));
  };

  readonly identify = (id?: Id, traits: Fields = {}) => {
    if (this.options.disable) {
      return;
    }
    const current = this.id();
    const known = current === null || current === id ? this.traits() : {};
    if (id) {
      this.id(id);
    }
    this.traits({ ...known, ...traits });
  };

  readonly logout = () => {
    this.anonymousId(null);
    this.id(null);
    this.traits({});
    // Otherwise the identifiers of an older version would come back.
    for (const name of Object.values(this.#keys.legacy ?? {})) {
      if (this.#legacy.get(name) !== null) {
        forgetCookie(name, this.#cookie);
      }
    }
  };

  readonly reset = () => {
    this.logout();
    this.#ids.clear(this.#keys.id);
    if (this.#keys.anonymous) {
      this.#ids.clear(this.#keys.anonymous);
    }
    this.#rules.onReset?.();
    this.#traits.clear(this.#keys.traits);
  };

  readonly load = () => this;
  readonly save = () => Boolean(this.options);

  #storedAnonymous(anonymous: string) {
    return textOf(
      this.#rules.cookieWins
        ? this.#ids.getConsistent(anonymous)
        : this.#ids.getAndSync(anonymous)
    );
  }

  #readAnonymous(anonymous: string) {
    const stored = this.#storedAnonymous(anonymous);
    if (stored) {
      return stored;
    }
    const adopted = this.#rules.adoptAnonymousId?.(this.#ids);
    if (adopted) {
      this.#ids.set(anonymous, adopted);
      this.#rules.onStored?.("stored");
      return adopted;
    }
    const { legacy } = this.#keys;
    const pair = legacy && textOf(this.#legacy.get(legacy.pair));
    return pair?.split("----").at(0);
  }
}
