import { isCallable } from "@ownside/core/callable";
import { exposeGlobal } from "@ownside/core/client";
import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Client } from "./client.js";

const shopEvents = new Set([
  "Added to Cart",
  "cart",
  "ordered",
  "searched",
  "viewed product",
]);
type LegacyEntry = readonly [name: string, value?: Value];
export interface LegacyQueue {
  push: (...entries: LegacyEntry[]) => void;
}
export interface LegacyGlobals extends Window {
  _loq?: LegacyEntry[] | LegacyQueue;
}

/** Tags that the frame of the first Lucky Orange script still holds. */
const frameTags = () => {
  const frame = document.querySelector<HTMLIFrameElement>("iframe#lo-cs-frame");
  const inner: (Window & { __lo_settings?: Fields }) | null | undefined =
    frame?.contentWindow;
  try {
    return listOf(fieldsOf(inner?.__lo_settings).tags);
  } catch {
    // The frame belongs to another origin.
    return [];
  }
};

/** Keep the _loq queue of older Lucky Orange snippets working. */
export const installLegacyQueue = (host: LegacyGlobals, client: Client) => {
  const tag = (name: Value) =>
    client.perform((current) => {
      const integrations =
        current.runtime?.context.settings.list("integrations");
      const hasShop = integrations?.some(
        ({ integrationId }) => integrationId === "shopify"
      );
      if (name && !(hasShop && shopEvents.has(String(name)))) {
        current.track(String(name));
      }
    });
  const perform = ([name, value]: LegacyEntry) => {
    if (name === "custom" && isFields(value)) {
      client.perform((current) => current.identify(value));
    } else if (name === "custom" && isText(value)) {
      client.perform((current) => current.identify(value));
    } else if (name === "tag") {
      tag(value);
    }
  };
  const known = host._loq;
  const early = Array.isArray(known) ? [...known] : [];
  const restore = exposeGlobal(host, "_loq", {
    push(...entries) {
      if (!Array.isArray(known) && known && isCallable(known.push)) {
        known.push(...entries);
      }
      for (const entry of entries) {
        perform(entry);
      }
    },
  });
  for (const entry of early) {
    perform(entry);
  }
  for (const name of frameTags()) {
    tag(name);
  }
  return restore;
};
