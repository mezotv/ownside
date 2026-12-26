import { randomId } from "@ownside/core/crypto";
import { copyValue, fieldsOf, isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { withDates } from "./dates.js";
import type { IdentityOptions } from "./settings.js";
import { readRawCookie } from "./stores.js";
import type { Stores } from "./stores.js";

const anonymousKey = "cb_anonymous_id";
interface Keys {
  id: string;
  old?: string | undefined;
  traits: string;
}
interface Hooks {
  /** The identifier changed to another one. */
  replaced?: () => void;
}

const createIdentity = (
  defaults: Keys,
  current: () => Stores,
  { replaced }: Hooks = {}
) => {
  let keys = defaults;
  let isPersistent = true;
  const memory: Fields = { id: undefined, traits: {} };

  const readId = (): Value =>
    (isPersistent ? current().ids.get(keys.id) : memory.id) ?? null;
  const writeId = (id: Value) => {
    if (isPersistent) {
      current().ids.set(keys.id, id);
    } else {
      memory.id = id;
    }
  };
  const id = (...next: [id?: Value]): Value => {
    const previous = readId();
    if (!next.length) {
      return previous;
    }
    const [value] = next;
    writeId(value);
    // The page can pass a number where the store holds text.
    if (previous !== null && value && String(previous) !== String(value)) {
      replaced?.();
    }
    return value;
  };
  const traits = (...next: [traits?: Fields | null]): Fields => {
    if (!next.length) {
      const stored = isPersistent
        ? current().traits.get(keys.traits)
        : memory.traits;
      return fieldsOf(withDates(copyValue(stored)));
    }
    const value = next[0] ?? {};
    if (isPersistent) {
      current().traits.set(keys.traits, value);
    } else {
      memory.traits = value;
    }
    return value;
  };
  const save = () => {
    if (isPersistent) {
      current().cookies.set(keys.id, id());
      current().traits.set(keys.traits, traits());
    }
    return isPersistent;
  };
  const logout = () => {
    id(null);
    traits({});
    current().cookies.remove(keys.id);
    current().traits.remove(keys.traits);
  };
  const options = (next: IdentityOptions = {}) => {
    isPersistent = next.persist ?? true;
    keys = {
      ...defaults,
      id: next.cookie?.key ?? defaults.id,
      old: next.cookie?.oldKey ?? defaults.old,
      traits: next.localStorage?.key ?? defaults.traits,
    };
  };
  return {
    id,
    identify(next?: Value, more?: Fields | null) {
      const previous = readId();
      const known = previous === null || previous === next ? traits() : {};
      if (next) {
        id(next);
      }
      traits({ ...known, ...more });
      save();
    },
    load() {
      const old = keys.old && current().cookies.get(keys.old);
      if (keys.old && isFields(old)) {
        id(old.id);
        traits(fieldsOf(old.traits));
        current().cookies.remove(keys.old);
        return;
      }
      id(current().cookies.get(keys.id));
      traits(fieldsOf(current().traits.get(keys.traits)));
    },
    logout,
    options,
    properties: traits,
    reset() {
      logout();
      options();
    },
    save,
    traits,
  };
};
export type ClearbitIdentity = ReturnType<typeof createIdentity>;

export const createGroup = (current: () => Stores) =>
  createIdentity({ id: "cb_group_id", traits: "cb_group_properties" }, current);

export const createUser = (current: () => Stores) => {
  const write = (id: Value) => current().ids.set(anonymousKey, id);
  const base = createIdentity(
    { id: "cb_user_id", old: "cb_user", traits: "cb_user_traits" },
    current,
    { replaced: () => write(null) }
  );
  const logout = () => {
    base.logout();
    write(null);
  };
  return {
    ...base,
    /** Read the visitor's own ID, creating it when there is none, or set it. */
    anonymousId(...next: [id?: string | null]): Value {
      if (next.length) {
        write(next[0]);
        return next[0];
      }
      const known = current().ids.get(anonymousKey);
      if (isPresent(known) && known) {
        return known;
      }
      // Clearbit's server used to set a cookie with an ID and a signature.
      const id = readRawCookie("_cb")?.split("----").at(0) || randomId();
      write(id);
      return id;
    },
    logout,
    reset() {
      logout();
      base.options();
    },
  };
};
export type ClearbitUser = ReturnType<typeof createUser>;
