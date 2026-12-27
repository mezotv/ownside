import type { Cart } from "@ownside/events";
import { openUnclaimed } from "@ownside/events/accounts";
import { defineVendor, expectConfig } from "@ownside/events/vendor";

import { createMetaPixel } from "./index.js";
import type { EventData } from "./types.js";

interface MetaCommand {
  event: string;
  payload: EventData;
  isCustom?: true;
}

const contents = ({ currency, items, value }: Cart): EventData => ({
  contents: items.map(({ id, price, quantity = 1 }) => ({
    id,
    quantity,
    ...(price !== undefined && { item_price: price }),
  })),
  currency,
  value,
});

/** Send events to a Meta Pixel. Its own automatic capture stays off. */
export const meta = ({ pixelId }: { pixelId: string }) => {
  const open = (consent: "grant" | "revoke") =>
    openUnclaimed(() =>
      createMetaPixel({
        consent,
        disablePushState: true,
        firstPartyCookies: true,
        keepalive: true,
        pixelId,
      })
    );
  return defineVendor<MetaCommand, "meta", "marketing">({
    account: `meta:${pixelId}`,
    custom: (event, payload) => ({ event, isCustom: true, payload }),
    forget() {
      const pixel = open("revoke");
      pixel.consent("revoke");
      pixel.destroy();
    },
    map: {
      add_to_cart: (data) => ({ event: "AddToCart", payload: contents(data) }),
      begin_checkout: (data) => ({
        event: "InitiateCheckout",
        payload: contents(data),
      }),
      generate_lead: ({ currency, value }) => ({
        event: "Lead",
        payload: currency === undefined ? {} : { currency, value },
      }),
      purchase: (data) => ({ event: "Purchase", payload: contents(data) }),
      sign_up: () => ({ event: "CompleteRegistration", payload: {} }),
    },
    name: "meta",
    problem: expectConfig(
      /^\d+$/u.test(pixelId),
      "pixelId",
      "Meta needs a numeric pixelId."
    ),
    purpose: "marketing",
    start() {
      const pixel = open("grant");
      return {
        dispose: pixel.destroy,
        page() {
          // Meta drops a repeated PageView unless it names its pixel.
          pixel.fbq("trackSingle", pixelId, "PageView");
          return true;
        },
        refuse: () => pixel.consent("revoke"),
        send: ({ event, isCustom, payload }, eventID) =>
          pixel.fbq(isCustom ? "trackCustom" : "track", event, payload, {
            eventID,
          }),
      };
    },
  });
};
