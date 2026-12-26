import type { Fields } from "@ownside/core/values";

import { debug, LEVEL } from "./debug.js";
import { EVENTS } from "./events.js";
import type { Site } from "./site.js";
import { encodeText } from "./text.js";

const longestBeacon = 65_536;
export type HitSender = ReturnType<typeof createHitSender>;

/** Send hits as base64 text. A purchase is tried again if the request fails. */
export const createHitSender = (
  site: Site,
  options: { isRepeatedOrder: () => boolean }
) => {
  const { bus, memory, network, reporter, settings } = site;
  const diagnose = (
    payload: Fields,
    body: string,
    beacon: boolean,
    retries: number
  ) => {
    let reason = "";
    if (!beacon) {
      reason = body.length > longestBeacon ? "size" : "browser";
    }
    reporter.pixel(
      "hit-diag",
      encodeText(
        JSON.stringify({
          c: payload.session_id,
          gt: settings.generateTime * 1000,
          m: options.isRepeatedOrder() ? 1 : 0,
          n: memory.hits,
          o: payload.order_id,
          on: navigator.onLine ? 1 : 0,
          p: settings.partner.pName,
          r: reason,
          rc: retries,
          s: body.length,
          t: beacon ? "b" : "x",
          u: payload.user_id,
          vs: document.visibilityState,
        })
      )
    );
  };
  const send = (
    payload: Fields,
    url = site.hosts.hit,
    retries = 3,
    isFirst = true
  ) => {
    const isPurchase = payload.page_type === "success";
    memory.hits += 1;
    if (isPurchase && isFirst) {
      bus.dispatch(EVENTS.successHit);
    }
    const body = encodeText(JSON.stringify(payload));
    const beacon = body.length <= longestBeacon && network.beacon(url, body);
    if (!beacon) {
      network.post(
        url,
        { body, ...(isPurchase && { timeout: 5000 }) },
        ({ ok, timedOut }) => {
          if (!ok && !timedOut && isPurchase && retries > 0) {
            send(payload, url, retries - 1, false);
          }
        }
      );
    }
    if (isPurchase && settings.partner.hde) {
      diagnose(payload, body, beacon, retries);
    }
    debug(
      "Hit Api - Event details: \n %s.",
      LEVEL.debug,
      JSON.stringify(payload)
    );
  };
  return {
    /** A hit needs a visitor and a partner. */
    isComplete: (payload: Fields) =>
      Boolean(payload.user_id && payload.partner_name),
    send,
  };
};
