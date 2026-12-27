import type { Cart } from "@ownside/events";
import { openUnclaimed } from "@ownside/events/accounts";
import { cleanAddress } from "@ownside/events/addresses";
import { isGoogleEvent, isGoogleField } from "@ownside/events/names";
import { defineVendor, expectConfig } from "@ownside/events/vendor";
import type { Grants, Past } from "@ownside/events/vendor";

import { createGtag } from "./index.js";
import type { GtagParameters } from "./values.js";

interface GoogleCommand {
  event: string;
  payload: GtagParameters;
}

const cart = ({ currency, items, value }: Cart): GtagParameters => ({
  currency,
  items: items.map(({ id, name, price, quantity = 1 }) => ({
    item_id: id,
    ...(name !== undefined && { item_name: name }),
    ...(price !== undefined && { price }),
    quantity,
  })),
  value,
});
const states = ({ marketing, measurement }: Grants) => {
  const ads = marketing ? "granted" : "denied";
  return {
    ad_personalization: ads,
    ad_storage: ads,
    ad_user_data: ads,
    analytics_storage: measurement ? "granted" : "denied",
  } as const;
};

/** Send events to a Google Analytics 4 property. */
export const googleAnalytics = ({ measurementId }: { measurementId: string }) =>
  defineVendor<GoogleCommand, "google-analytics", "measurement">({
    account: `google:${measurementId}`,
    custom: (event, payload) => ({ event, payload }),
    map: {
      add_to_cart: (data) => ({ event: "add_to_cart", payload: cart(data) }),
      begin_checkout: (data) => ({
        event: "begin_checkout",
        payload: cart(data),
      }),
      generate_lead: (data) => ({
        event: "generate_lead",
        payload: { ...data },
      }),
      purchase: ({ order_id, ...data }) => ({
        event: "purchase",
        payload: { ...cart(data), transaction_id: order_id },
      }),
      sign_up: (data) => ({ event: "sign_up", payload: { ...data } }),
    },
    name: "google-analytics",
    problem: expectConfig(
      /^G-[A-Z0-9]+$/u.test(measurementId),
      "measurementId",
      "Google Analytics needs a measurementId such as G-XXXXXXXXXX."
    ),
    purpose: "measurement",
    // The client takes 20 events in one burst. This leaves room for the page
    // view and for what follows.
    queueLimit: 15,
    reserves: (kind, name) =>
      kind === "event" ? isGoogleEvent(name) : isGoogleField(name),
    start(granted) {
      let { marketing: hasAds } = granted;
      /** Without consent for ads, Google gets no click IDs. */
      const addressOf = (address: string) =>
        hasAds ? address : cleanAddress(address);
      // A hit can wait for seconds, and the consent for ads can end in that time.
      let isDropped = false;
      const tag = openUnclaimed(() =>
        createGtag({
          cleanAddress: addressOf,
          consent: true,
          onDrop: () => {
            isDropped = true;
          },
        })
      );
      const report = (event: string, parameters: GtagParameters) => {
        isDropped = false;
        tag.event(event, parameters);
        if (isDropped) {
          throw new Error(
            "Google Analytics dropped this event. It takes 20 events in one burst, then 5 per second, and 5000 per day."
          );
        }
      };
      const place = (past?: Past) => ({
        page_location: addressOf(past?.page ?? location.href),
        page_referrer: addressOf(document.referrer),
        page_title: past?.title ?? document.title,
      });
      /** Google's own automatic events read these too. */
      const locate = () => tag.set(place());
      tag.consentDefault(states(granted));
      locate();
      tag.config(measurementId, { send_page_view: false });
      return {
        dispose: tag.dispose,
        page(reason) {
          if (reason === "restore") {
            return false;
          }
          locate();
          report("page_view", place());
          return true;
        },
        refuse: () => tag.consent(false),
        rum({ name, data }) {
          report(name, { ...data, ...place() });
        },
        // Google Analytics takes the page of an earlier event, but not its time.
        send({ event, payload }, id, past) {
          locate();
          report(event, { ...payload, ...place(past), event_id: id });
        },
        updateConsent(next) {
          hasAds = next.marketing;
          locate();
          tag.consentUpdate(states(next));
        },
      };
    },
  });
