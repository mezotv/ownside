import { md5Hex } from "@ownside/core/digests";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { copyValue, fieldsOf, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createCookie } from "./cookies.js";
import { names } from "./names.js";
import type { Site } from "./settings.js";
import type { Signals } from "./signals.js";
import { decodeText, encodeText } from "./text.js";

const storageKey = names.attributes;

/** Merge attributes and sort their names, so that equal sets have equal hashes. */
const merge = (current: Fields, changes: Fields) => {
  const merged = { ...current, ...changes };
  const sorted: Fields = {};
  for (const name of Object.keys(merged).toSorted()) {
    if (name !== "length") {
      sorted[name] = merged[name];
    }
  }
  return sorted;
};

/** Remember what the site tells about the visitor. */
export const createAttributes = (site: Site, signals: Signals) => {
  const cached = createCookie(names.cached, { seconds: 0 });
  const hash = createCookie(names.hash, { seconds: 120 });
  let id: string | null | undefined;
  let values: Fields = {};

  const load = () => {
    if (!site.userAttributes || cached.get() !== "true") {
      return;
    }
    const text = readStorage("localStorage", storageKey) ?? "";
    const stored = parseFields(text) ?? parseFields(decodeText(text));
    if (stored) {
      id =
        isText(stored.userId) || stored.userId === null
          ? stored.userId
          : undefined;
      values = fieldsOf(stored.attributes);
    }
  };
  const forget = () => {
    cached.clear();
    writeStorage("localStorage", storageKey, null);
  };

  load();
  return {
    forget,
    get: (name: string | undefined): Value =>
      name === "user_id" ? id : name && values[name],
    get id() {
      return id;
    },
    /** Remember the sent attributes for as long as the page stays open. */
    refresh: hash.refresh,
    /** Another user ID replaces everything that the page said before. */
    set(user: string | null, changes: Fields) {
      if (!site.userAttributes) {
        return;
      }
      if (id !== undefined && id !== null && user !== null && id !== user) {
        id = undefined;
        values = {};
        forget();
      }
      if (user !== null || id === undefined) {
        id = user;
      }
      values = merge(values, copyValue(changes));
      writeStorage(
        "localStorage",
        storageKey,
        encodeText(JSON.stringify({ attributes: values, userId: id }))
      );
      cached.set("true");
      signals.signal("user-attributes-set");
    },
    /** Return the attributes if they differ from the ones sent in the last two minutes. */
    unsent() {
      if (id === undefined && Object.keys(values).length === 0) {
        return;
      }
      const current = md5Hex(
        JSON.stringify({ allAttributes: values, userId: id })
      );
      if (hash.get() === current) {
        hash.refresh();
        return;
      }
      hash.set(current);
      return values;
    },
    get values() {
      return values;
    },
  };
};
export type UserAttributes = ReturnType<typeof createAttributes>;
