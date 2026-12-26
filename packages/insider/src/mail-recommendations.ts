import { isFields, parseFields } from "@ownside/core/values";

import { pageLocation, pageParameter } from "./addresses.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import type { Site } from "./site.js";
import { decodeText, encodeText } from "./text.js";

const prefix = "ins-mr-referred-products-";

/** Credit an order to the products that an email recommended. */
export const createMailRecommendations = (site: Site, logs: Logs) => {
  const { flow, rules, session, shop, store } = site;
  return {
    /** Remember the products of the email that brought the visitor to a product. */
    remember() {
      if (flow.analyticsOnly || !rules("isOnProductPage")) {
        return;
      }
      const link = parseFields(decodeText(pageParameter("ins_mr")));
      if (
        link?.campaignId !== undefined &&
        link.recommendedItemIds !== undefined
      ) {
        store.set(prefix + String(link.campaignId), link.recommendedItemIds);
      }
    },
    sell() {
      if (flow.analyticsOnly) {
        return;
      }
      const mails = store.entries().filter(({ name }) => name.includes(prefix));
      for (const { id } of shop.paid) {
        for (const { name, value } of mails) {
          const isRecommended =
            Array.isArray(value) && value.some((item) => item === id);
          if (isRecommended && !isFields(id)) {
            logs.send(LOG.mailRecommendations, {
              ...logs.price(),
              ...logs.sale(),
              campId: name.replace(prefix, ""),
              logType: "mail-recommendation-sale",
              referer: shop.cartAmount,
              sessionId: encodeText(session.id ?? ""),
              url: pageLocation(),
            });
          }
        }
      }
    },
  };
};
export type MailRecommendations = ReturnType<typeof createMailRecommendations>;
