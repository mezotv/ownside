import { numberOf, parseFields } from "@ownside/core/values";

import type { Account } from "./config.js";
import { shopPage } from "./shop-page.js";
import { keys, sessionKeys } from "./storage.js";
import type { Storage } from "./storage.js";

// Shopify gives these two IDs to visitors it does not track.
const anonymous = new Set([
  "00000000-0000-0000-4000-000000000000",
  "00000000-0000-0000-5000-000000000000",
]);

/** A link from another store of the account can bring the ID along. */
const linkedId = /^[\w-]{1,64}$/u;

/** The IDs of this browser and visit, which connect a chat to later orders. */
export const createIdentity = (account: Account, storage: Storage) => {
  let guest: string | undefined;
  const count = (name: string) =>
    numberOf(parseFields(storage.get(name))?.value) ?? 0;
  const setCount = (name: string, value: number) =>
    storage.setValue(name, { expiry: null, value });
  const addTab = () => setCount(keys.tabs, count(keys.tabs) + 1);
  /** This tab is part of the stored count of open tabs. */
  let counted = false;
  const leave = () => {
    if (!counted) {
      return;
    }
    counted = false;
    const rest = count(keys.tabs) - 1;
    if (rest > 0) {
      setCount(keys.tabs, rest);
    } else {
      storage.remove(keys.tabs);
    }
  };

  const findGuest = () => {
    const given =
      new URLSearchParams(window.location.search).get("gmkid") ?? "";
    const linked = linkedId.test(given) ? given : undefined;
    const { visitor } = shopPage();
    return (
      storage.get(keys.guest) ??
      linked ??
      (visitor && !anonymous.has(visitor) ? visitor : crypto.randomUUID())
    );
  };
  const guestId = () => {
    if (guest === undefined) {
      guest = findGuest().replaceAll('"', "");
      storage.set(keys.guest, guest);
    }
    return guest;
  };
  const sessionId = () => {
    const known = storage.session.get(sessionKeys.id);
    if (known) {
      return known;
    }
    const created = crypto.randomUUID();
    storage.session.set(sessionKeys.id, created);
    return created;
  };
  return {
    guestId,
    /** Take this tab out of the count of open tabs. */
    leave,
    /** Attribute an order to this visitor. */
    revenueId: () =>
      [account.shopType, account.shopName, guestId(), sessionId()].join(":"),
    sessionId,
    /** Count this tab and, for a new visit, the visit. */
    startVisit(signal: AbortSignal) {
      addTab();
      if (!storage.session.get(sessionKeys.started)) {
        storage.session.set(sessionKeys.started, new Date().toISOString());
      }
      const internal = document.referrer.startsWith(window.location.origin);
      const reloaded = performance
        .getEntriesByType("navigation")
        .some((entry) => "type" in entry && entry.type === "reload");
      const isNew = count(keys.tabs) <= 1 && !internal && !reloaded;
      setCount(keys.visits, Math.max(1, count(keys.visits) + (isNew ? 1 : 0)));
      counted = true;
      window.addEventListener("pagehide", leave, { signal });
      window.addEventListener(
        "pageshow",
        ({ persisted }) => {
          if (persisted && !counted) {
            counted = true;
            addTab();
          }
        },
        { signal }
      );
    },
    /** Milliseconds since this visit began. */
    visitTime() {
      const started = storage.session.get(sessionKeys.started);
      return started ? Date.now() - Date.parse(started) : 0;
    },
    get visits() {
      return count(keys.visits);
    },
  };
};
export type Identity = ReturnType<typeof createIdentity>;
