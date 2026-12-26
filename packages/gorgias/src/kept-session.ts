import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Privacy } from "./privacy.js";
import { keys, prefix, privatePrefix } from "./storage.js";
import { conversationIn } from "./token.js";

const recent = 3 * 24 * 60 * 60 * 1000;
const largestId = 2_147_483_647;
const recovered = `${privatePrefix}shopify-recovered-conversation`;
const signIns = [keys.accessToken, keys.flowsToken, keys.ordersToken];
/** What may only stay in the browser with a permission. */
const personal = [
  ...signIns,
  keys.email,
  keys.guest,
  keys.shopSession,
  keys.portal,
  keys.lastSeen,
  keys.lastPending,
  keys.lastPendingLive,
  keys.lastMessage,
  keys.lastHuman,
  keys.lastReceived,
  keys.lastActive,
  keys.assistantOutcome,
  keys.privacy,
  keys.assistantState,
  keys.customerEmail,
  keys.customerId,
  keys.customerName,
  keys.activity,
];

const readKept = (name: string) =>
  readStorage("localStorage", `${prefix}${name}`);
const writeKept = (name: string, value: string | null) =>
  writeStorage("localStorage", `${prefix}${name}`, value);
const readSession = (name: string) =>
  readStorage("sessionStorage", `${privatePrefix}${prefix}${name}`);
const writeSession = (name: string, value: string | null) =>
  writeStorage("sessionStorage", `${privatePrefix}${prefix}${name}`, value);

/** Keep what the visitor did in this tab, now that the store allows it. */
const keep = () => {
  if (signIns.every((name) => readSession(name) === null)) {
    return;
  }
  const conversation = readStorage("sessionStorage", recovered);
  const isSame =
    conversation !== null &&
    conversation === conversationIn(readSession(keys.accessToken) ?? "") &&
    conversation === conversationIn(readKept(keys.accessToken) ?? "");
  for (const name of personal) {
    const value = readSession(name);
    if (value !== null || !isSame) {
      writeKept(name, value);
    }
    writeSession(name, null);
  }
  writeStorage("sessionStorage", recovered, null);
  writeKept(keys.updated, String(Date.now()));
};

/** Move chat state between the browser and this tab when the visitor's choice changes. */
export const createKeptSession = (privacy: Privacy) => {
  let isKept = !privacy.applies;
  let isCleared = false;
  const settle = () => {
    if (!privacy.applies) {
      return;
    }
    if (privacy.preferences) {
      isCleared = false;
      if (!isKept) {
        keep();
        isKept = true;
      }
      return;
    }
    if (isKept) {
      for (const name of personal) {
        const value = readKept(name);
        if (value !== null) {
          writeSession(name, value);
        }
      }
      isKept = false;
    }
    if (privacy.isRefused && !isCleared) {
      writeStorage("sessionStorage", recovered, null);
      for (const name of [...personal, keys.updated]) {
        writeKept(name, null);
      }
      isCleared = true;
    }
  };
  return {
    /** Remember when the conversation was last active, for a visitor who has yet to choose. */
    note(conversation: string, source: Value) {
      if (!privacy.applies || !conversation) {
        return;
      }
      const now = Date.now();
      const times = listOf(source)
        .map(fieldsOf)
        .filter(
          ({ conversationId, deletedDatetime, id }) =>
            conversationId === conversation &&
            !deletedDatetime &&
            Number.isInteger(id) &&
            (numberOf(id) ?? 0) > 0 &&
            (numberOf(id) ?? 0) <= largestId
        )
        .map(({ createdDatetime }) => Date.parse(textOf(createdDatetime) ?? ""))
        .filter((time) => time <= now);
      const timestamp = Math.max(0, ...times);
      const known = parseFields(
        (privacy.preferences ? readKept : readSession)(keys.activity)
      );
      const isKnown =
        known?.conversationId === conversation &&
        (numberOf(known.timestamp) ?? 0) >= timestamp;
      if (timestamp > 0 && !isKnown) {
        (privacy.preferences ? writeKept : writeSession)(
          keys.activity,
          JSON.stringify({ conversationId: conversation, timestamp })
        );
      }
    },
    /** A recent conversation from before the store asked for a choice. */
    recover() {
      const token = privacy.isOpen ? readKept(keys.accessToken) : null;
      if (!token) {
        return;
      }
      const stored = readKept(keys.activity);
      const activity = parseFields(stored);
      if (stored && activity?.conversationId !== conversationIn(token)) {
        return;
      }
      const last = activity
        ? (numberOf(activity.timestamp) ?? Number.NaN)
        : Date.parse(readKept(keys.lastMessage) ?? "");
      const age = Date.now() - last;
      return age >= 0 && age < recent ? token : undefined;
    },
    /** The service recognized the recovered conversation, so this tab goes on with it. */
    restore(conversation: string) {
      writeStorage("sessionStorage", recovered, conversation);
      for (const name of [keys.activity, keys.lastMessage, keys.email]) {
        const value = readKept(name);
        if (value !== null && readSession(name) === null) {
          writeSession(name, value);
        }
      }
    },
    settle,
  };
};
export type KeptSession = ReturnType<typeof createKeptSession>;
