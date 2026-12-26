import { readCookie } from "@ownside/core/cookies";
import { hiddenFrame } from "@ownside/core/frames";
import { whenParsed } from "@ownside/core/page";
import { isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { trackingHost } from "./delivery.js";
import type { Identity } from "./identity.js";
import { parameterText, queryText } from "./payload.js";
import { simplify } from "./properties.js";
import { kinds } from "./tokens.js";

const cookie = "_sctr";
const interval = 604_800_000;
const finished = "cmdone";
const attributes = { role: "presentation" };

const modes = (value: Value) =>
  Array.isArray(value) || isText(value) ? parameterText(value) : undefined;
/** Whether Snap's page has confirmed a sync within the last seven days. */
const isRecent = (saved: string | undefined) => {
  const time = Number(saved?.split("|")[1]?.split(",")[0]);
  return time > 0 && time >= Date.now() - interval;
};

/** Cookie matching with Snap's partners, which runs in hidden pages on Snap's own origin. */
export const cookieSync = (
  signal: AbortSignal,
  identity: Identity,
  build: string
) => {
  const visitor = () => {
    const click = identity.record(kinds.click);
    return {
      // These two are absent for a visitor who did not arrive from an ad.
      s_r_id: click?.id,
      s_r_ids: click?.source,
      u_sclid: identity.id(kinds.local),
      u_scsid: identity.id(kinds.session),
    };
  };
  const open = (path: string, fields: Fields, stop: AbortController) => {
    const url = `${trackingHost()}${path}?${queryText(fields)}`;
    return hiddenFrame(AbortSignal.any([signal, stop.signal]), {
      attributes,
      url,
    });
  };
  const openPartner = async (partner: Value) => {
    const stop = new AbortController();
    await open(
      "/cm/s",
      { bt: build, cb: Date.now(), pnid: partner, ...visitor() },
      stop
    );
    stop.abort();
  };
  return {
    /** Start the weekly sync for a new pixel. */
    begin(pixel: string, properties: Fields) {
      const [, wanted] =
        Object.entries(properties).find(
          ([name]) => simplify(name) === "syncmodes"
        ) ?? [];
      if (isRecent(readCookie(cookie))) {
        return;
      }
      whenParsed(signal, () => {
        const stop = new AbortController();
        const origin = trackingHost();
        window.addEventListener(
          "message",
          ({ data, origin: sender }: MessageEvent<Value>) => {
            if (sender !== origin) {
              return;
            }
            if (data === finished) {
              const midnight = new Date().setHours(0, 0, 0, 0);
              identity.setCookie(cookie, `1|${midnight}`);
            }
            stop.abort();
          },
          { signal: AbortSignal.any([signal, stop.signal]) }
        );
        open(
          "/cm/i",
          { pid: pixel, sync_modes: modes(wanted), ...visitor() },
          stop
        );
      });
    },
    /** Sync with the listed partners, and tell the parent page when all have loaded. */
    async partners(list: Value) {
      await Promise.all(listOf(list).map(openPartner));
      if (document.referrer && !signal.aborted) {
        window.parent.postMessage(finished, document.referrer);
      }
    },
  };
};
export type CookieSync = ReturnType<typeof cookieSync>;
