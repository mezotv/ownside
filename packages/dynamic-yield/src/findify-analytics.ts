import { cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { tryBeacon } from "@ownside/core/transport";
import { parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { random } from "./hashes.js";

const symbols =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const idLength = 16;
const keys = {
  session: { lifetime: 1_800_000, name: "_findify_visit" },
  visitor: { lifetime: 946_080_000_000, name: "_findify_uniq" },
} as const;
type Key = (typeof keys)[keyof typeof keys];

const expiryName = ({ name }: Key) => `__storejs_expire_mixin_${name}`;
const read = (key: Key) => {
  const expiry = readStorage("localStorage", expiryName(key));
  if (expiry && Number(expiry) <= Date.now()) {
    return null;
  }
  const stored = parseValue(readStorage("localStorage", key.name) ?? "null");
  return stored ? String(stored) : null;
};
const create = (key: Key) => {
  const id = Array.from(
    { length: idLength },
    () => symbols[Math.floor(random() * symbols.length)]
  ).join("");
  writeStorage("localStorage", key.name, JSON.stringify(id));
  writeStorage(
    "localStorage",
    expiryName(key),
    String(Date.now() + key.lifetime)
  );
  return id;
};
const isKnown = () => Boolean(read(keys.visitor) && read(keys.session));
const hasOptedOut = () =>
  cookieEntries().some(
    ([name, value]) => name === "findify_optout" && value.startsWith("1")
  );

/** Remove what Findify keeps in this browser. */
export const forgetFindify = () => {
  for (const key of Object.values(keys)) {
    writeStorage("localStorage", key.name, null);
    writeStorage("localStorage", expiryName(key), null);
  }
};

/** Send events as Findify's public analytics library does. */
export const createFindifyAnalytics = (signal: AbortSignal) => {
  const persist = isKnown();
  return ({ key }: { key: string }) => ({
    sendEvent(event: string, given: Fields) {
      if (signal.aborted) {
        return false;
      }
      const { force: _force, ...properties } = given;
      if (event === "view-page") {
        properties.ref ??= document.referrer;
        if (properties.item_id) {
          properties.page_type ??= "product-details";
        }
      }
      const isOut = hasOptedOut();
      const uid = isOut ? "0" : (read(keys.visitor) ?? create(keys.visitor));
      const sid = isOut ? "0" : (read(keys.session) ?? create(keys.session));
      const user = { exist: isKnown(), persist, sid, uid };
      const address = `https://api.findify.io/v4/${encodeURIComponent(key)}/feedback?key=${encodeURIComponent(key)}`;
      const body = { event, properties, t_client: Date.now(), user };
      return tryBeacon(address, JSON.stringify(body));
    },
  });
};
