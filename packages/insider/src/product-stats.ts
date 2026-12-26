import type { Fields } from "@ownside/core/values";

import { EVENTS } from "./events.js";
import type { Site } from "./site.js";
import { encodeText } from "./text.js";

/** Count products in carts and orders. Insider uses the counts as social proof. */
export const countProducts = ({
  bus,
  flow,
  hosts,
  network,
  rules,
  settings,
  shop,
  signal,
}: Site) => {
  const send = (url: string, products: Fields[]) => {
    if (products.length > 0) {
      network.post(url, {
        body: encodeText(
          JSON.stringify(
            Object.fromEntries([
              ["partner", settings.partner.pName],
              ["uniqueIds", products.map(({ id }) => id)],
            ])
          )
        ),
        headers: { "Content-Type": "text/plain" },
      });
    }
  };
  if (flow.analyticsOnly || !settings.features.productStats) {
    return;
  }
  bus.on(signal, EVENTS.salesLog, () => send(hosts.purchaseStats, shop.paid));
  if (rules("isOnCartPage")) {
    send(hosts.basketStats, shop.cart);
  }
};
