import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageLocation } from "./addresses.js";
import { SHOWN } from "./campaigns.js";
import type { Campaigns } from "./campaigns.js";
import { SECOND } from "./clock.js";
import { EVENTS } from "./events.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import {
  CAMPAIGN_PREFIX,
  isCampaignName,
  NAMES,
  NEWSLETTER_PREFIX,
} from "./names.js";
import type { Site } from "./site.js";

/** The product number of campaigns that change the page itself. */
const pageCampaign = 20;

/** Credit an order to the campaigns that the visitor saw. */
export const createSalesLogs = (
  { bus, shop, store }: Site,
  campaigns: Campaigns,
  logs: Logs
) => {
  const send = (id: number | string, salesType: string) => {
    const kind = campaigns.get(String(id))?.pt;
    const isPageCampaign =
      kind === pageCampaign || (!kind && String(id).includes("c"));
    const sale = logs.sale();
    logs.send(
      isPageCampaign ? LOG.custom : LOG.campaign,
      {
        ...sale,
        campId: id,
        orderId: sale.orderId || store.get(NAMES.lastOrder),
        referer: shop.cartAmount,
        salesType,
        url: pageLocation(),
      },
      { keepAlive: true, pixelOnly: true }
    );
  };
  const latest = (date: "joDa" | "viDa") => {
    const dateOf = (value: Fields[string]) => Number(fieldsOf(value)[date]);
    const [first] = store
      .entries()
      .filter(({ name }) => !name.startsWith(NEWSLETTER_PREFIX))
      .filter(({ value }) => dateOf(value) > 0)
      .toSorted((left, right) => dateOf(right.value) - dateOf(left.value));
    return first?.name.replace(CAMPAIGN_PREFIX, "");
  };
  return () => {
    send(0, "sa-co");
    const joined = latest("joDa");
    if (joined !== undefined && campaigns.status(joined).joined) {
      send(joined, "sales");
    }
    const seen = latest("viDa");
    if (seen !== undefined) {
      const status = campaigns.status(seen);
      if (status[SHOWN] && !status.joined) {
        send(seen, "bounce-sales");
      }
    }
    for (const { name } of store.entries()) {
      if (isCampaignName(name)) {
        const id = name.replace(CAMPAIGN_PREFIX, "");
        const ends = Number(campaigns.storage(id)?.salesLogDuration) * SECOND;
        if (campaigns.status(id)[SHOWN] && !(Date.now() > ends)) {
          send(id, "variation-sales");
        }
      }
    }
    bus.dispatch(EVENTS.salesLog);
  };
};
