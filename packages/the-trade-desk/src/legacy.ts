import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import { idList, targetOf } from "./configs.js";
import type { PixelSession } from "./session.js";
import type {
  TradeDeskCommand,
  TradeDeskEvent,
  TradeDeskInit,
  UidConfig,
} from "./types.js";

const eventDelay = 1000;

export type LegacyArguments = [
  advertiserId: string,
  pixelIds: string | string[],
  url: string,
  extra?: Fields | null,
  uidConfig?: UidConfig | null,
];

/** Run a snippet from the first two versions of the pixel: one init and one event. */
export const runLegacy = (
  [advertiserId, pixels, url, extra, uidConfig]: LegacyArguments,
  topUrl: string | undefined,
  push: (command: TradeDeskCommand) => void,
  current: () => { session: PixelSession; signal: AbortSignal } | undefined
) => {
  const pixelIds = idList(pixels);
  if (!advertiserId || !pixelIds || !URL.canParse(url)) {
    return;
  }
  const init: TradeDeskInit = {
    advertiserId,
    pixelIds,
    rootUrl: `https://${new URL(url).hostname}`,
  };
  const event: TradeDeskEvent = { adv: advertiserId, pixel_ids: pixelIds };
  if (topUrl !== undefined) {
    init.referrerUrl = topUrl;
    event.referrer_url = topUrl;
  }
  if (uidConfig) {
    init.uidConfig = uidConfig;
  }
  const values = new Map<string, Value>(Object.entries(extra ?? {}));
  if (values.has("cookie_sync")) {
    init.enableCookieSyncing = values.get("cookie_sync") === "1";
    values.delete("cookie_sync");
  }
  if (values.has("fmt")) {
    const format = String(values.get("fmt"));
    values.set("fmt", format);
    if (format === "4") {
      init.enableCookieSyncing = false;
    }
  }
  Object.assign(event, Object.fromEntries(values));
  push(["init", init]);
  const active = current();
  if (!active) {
    return;
  }
  const { session, signal } = active;
  later(signal, eventDelay, () => {
    const config = session.configs.match(targetOf(event));
    if (!config?.uidConfig || !session.uid.waiting) {
      push(["event", event]);
      return;
    }
    // The page may still learn an identity, so wait until the visitor leaves it.
    const done = new AbortController();
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          done.abort();
          session.send(event, config);
        }
      },
      { signal: AbortSignal.any([signal, done.signal]) }
    );
  });
};
