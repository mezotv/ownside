import { isFields, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { getCookie, orgCookie, logCookie } from "./jar.js";
import type { Logger } from "./logger.js";

const minute = 60_000;
const lifetime = 527_040 * minute;
const throttle = 30 * minute;
export const lastClickKey = "_les_lsc";
export type AdIdentity = "id5Id" | "rampId" | "surferId";

const current = (value: Value, expires: Value) =>
  Number(expires) > Date.now() ? value : undefined;

/** One cookie holds everything that Adobe Advertising remembers. */
export const createAdCookie = (
  orgId: string,
  log: { logger: Logger; signal: AbortSignal }
) => {
  const name = orgCookie(orgId, "advertising");
  const read = (): Fields => {
    try {
      return parseFields(decodeURIComponent(getCookie(name) ?? "")) ?? {};
    } catch {
      return {};
    }
  };
  const get = (key: string) => read()[key];
  const set = (values: Fields) =>
    logCookie(
      log,
      name,
      encodeURIComponent(JSON.stringify({ ...read(), ...values })),
      { expires: new Date(Date.now() + lifetime) }
    );
  return {
    get,
    /** The visitor's last clicks on search and display ads. */
    lastClicks(): Fields {
      const search = get(lastClickKey);
      const time = isFields(search) ? search["click_time"] : undefined;
      const display = current(get("ev_lcc"), get("displayClickCookieExpires"));
      return {
        ...(time && { lastSearchClick: time }),
        ...(display && { lastDisplayClick: display }),
      };
    },
    markConverted(identities: AdIdentity[]) {
      const now = Date.now();
      set({
        ...Object.fromEntries(
          identities.map((identity) => [`${identity}_last_conversion`, now])
        ),
        lastConversionTime: now,
      });
    },
    rampId: () => current(get("rampId"), get("rampIdExpires")),
    set,
    throttled(identity: AdIdentity) {
      const last = Number(get(`${identity}_last_conversion`));
      return Boolean(last) && Date.now() - last < throttle;
    },
  };
};
export type AdCookie = ReturnType<typeof createAdCookie>;
