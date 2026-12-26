import { later } from "@ownside/core/client";
import { compact, fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { keys } from "./storage.js";

/** Details of a visitor that the service can keep, by the name of their local copy. */
const shared = new Map<string, string>([
  [keys.customerEmail, "customerEmail"],
  [keys.email, "email"],
  [keys.flowsToken, "flowsAccessToken"],
  [keys.ordersToken, "ordersAccessToken"],
]);
/** Local copies that must go once the service keeps these details. */
export const sharedNames = [...shared.keys(), keys.portal];
const retry = { first: 5000, longest: 60_000 };

export const frames = {
  answer: "client-storage",
  request: "client-storage-request",
  saved: "client-storage-updated",
  update: "client-storage-update",
};

/**
 * Some accounts keep the address and sign-ins of a visitor on the server instead of in
 * the browser. Changes are repeated until the service confirms them.
 */
export const createSharedDetails = (
  send: (type: string, data: Fields) => boolean,
  signal: AbortSignal
) => {
  const values = new Map<string, string | null>();
  const changed = new Set<string>();
  let pending: Fields = {};
  let revision = 0;
  let delay = retry.first;
  let cancel: (() => void) | undefined;

  const push = () => {
    cancel?.();
    cancel = undefined;
    if (
      Object.keys(pending).length > 0 &&
      send(frames.update, { ...pending, revision })
    ) {
      cancel = later(signal, delay, () => {
        delay = Math.min(delay * 2, retry.longest);
        push();
      });
    }
  };
  return {
    get: (name: string) => values.get(shared.get(name) ?? "") ?? null,
    has: (name: string) => shared.has(name),
    onConnected() {
      push();
      send(frames.request, {});
    },
    /** Apply an answer of the service. Returns the known address, when it sent one. */
    onFrame(type: string, data: Value) {
      const source = fieldsOf(data);
      if (type === frames.saved) {
        if ((numberOf(source.revision) ?? 0) >= revision) {
          cancel?.();
          cancel = undefined;
          pending = {};
          delay = retry.first;
        }
        return true;
      }
      if (type !== frames.answer) {
        return false;
      }
      for (const field of shared.values()) {
        // A change of this page is newer than the answer.
        if (!changed.has(field)) {
          values.set(field, textOf(source[field]) ?? null);
        }
      }
      return true;
    },
    set(name: string, value: string | null) {
      const field = shared.get(name);
      if (field === undefined) {
        return;
      }
      values.set(field, value || null);
      changed.add(field);
      pending = { ...compact(pending), [field]: value || null };
      revision = Math.max(Date.now(), revision + 1);
      delay = retry.first;
      push();
    },
  };
};
export type SharedDetails = ReturnType<typeof createSharedDetails>;
