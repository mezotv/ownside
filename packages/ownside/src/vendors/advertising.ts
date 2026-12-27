import { createAdroll } from "@ownside/adroll";
import { createAmazonAds } from "@ownside/amazon-ads";
import { createAttentive } from "@ownside/attentive";
import type { StandardName } from "@ownside/events";
import { createLiveIntent } from "@ownside/liveintent";
import { createMicrosoftUet } from "@ownside/microsoft-uet";
import { createPinterest } from "@ownside/pinterest";
import { createRedditPixel } from "@ownside/reddit";
import { createSnapchat } from "@ownside/snapchat";
import { createTheTradeDesk } from "@ownside/the-trade-desk";
import { createTikTokPixel } from "@ownside/tiktok";
import { createXPixel } from "@ownside/x";

import { named, limited, properties } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const adroll = (options: Settings<typeof createAdroll>) =>
  named({
    account: options.pixelId,
    name: "adroll",
    names: {
      add_to_cart: "addToCart",
      begin_checkout: "begin_checkout",
      generate_lead: "generate_lead",
      purchase: "purchase",
      sign_up: "sign_up",
    },
    open: (consent) => createAdroll({ ...options, consent }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
    send: (client, { event, payload, items, amounts }) =>
      client.event(event, {
        ...payload,
        ...(amounts.value !== undefined && { conversion_value: amounts.value }),
        ...(items && {
          products: items.map(({ id, quantity = 1 }) => ({
            product_id: id,
            quantity,
          })),
        }),
      }),
  });

export const amazonAds = (options: Settings<typeof createAmazonAds>) =>
  named({
    account: options.tagId,
    name: "amazon-ads",
    names: {
      add_to_cart: "AddToShoppingCart",
      begin_checkout: "Checkout",
      generate_lead: "Lead",
      purchase: "Off-AmazonPurchases",
      sign_up: "SignUp",
    },
    open: (consent) => createAmazonAds({ ...options, consent, rules: false }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
    send: (client, { event, payload }, id) =>
      client.event(event, {
        ...payload,
        clientDedupeId: id,
        currencyCode: payload.currency,
      }),
  });

export const liveintent = (options: Settings<typeof createLiveIntent>) =>
  named({
    account: options.appId ?? "site",
    name: "liveintent",
    open: (consent) => createLiveIntent({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit) =>
      client.collect({ ...properties(hit), event: hit.event }),
  });

export const microsoftUet = (options: Settings<typeof createMicrosoftUet>) =>
  named({
    account: options.id,
    name: "microsoft-uet",
    open: (consent) =>
      createMicrosoftUet({
        ...options,
        consent,
        disableAutoPageView: true,
        disableVisibilityEvents: true,
        enableAutoSpaTracking: false,
      }),
    page: (client) => {
      // UET resolves the embedding page as a unit. A virtual path would
      // splice a child route onto the embedding origin.
      if (window === window.top) {
        client.pageView(location.pathname + location.search);
      } else {
        client.event("page_view");
      }
    },
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
    send: (client, { event, payload }) =>
      client.event(event, {
        ...payload,
        revenue_value: payload.value,
        transaction_id: payload.order_id,
      }),
  });

export const pinterest = (options: Settings<typeof createPinterest>) =>
  named({
    account: options.tagId,
    name: "pinterest",
    names: {
      add_to_cart: "addtocart",
      begin_checkout: "initiatecheckout",
      generate_lead: "lead",
      purchase: "checkout",
      sign_up: "signup",
    },
    open: (consent) =>
      createPinterest({ ...options, automaticMetadata: false, consent }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
    send: (client, { event, payload, items }, id) =>
      client.track(event, {
        ...payload,
        event_id: id,
        ...(items && {
          line_items: items.map((item) => ({
            product_id: item.id,
            product_quantity: item.quantity ?? 1,
            ...(item.price !== undefined && { product_price: item.price }),
          })),
        }),
      }),
  });

export const snapchat = (options: Settings<typeof createSnapchat>) =>
  named({
    account: String(options.pixelId),
    name: "snapchat",
    names: {
      add_to_cart: "ADD_CART",
      begin_checkout: "START_CHECKOUT",
      generate_lead: "generate_lead",
      purchase: "PURCHASE",
      sign_up: "SIGN_UP",
    },
    open: (consent) =>
      createSnapchat({ ...options, consent, cookieSync: false }),
    page: (client) => client.track("PAGE_VIEW"),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload, items, amounts }, id) =>
      client.track(event, {
        ...payload,
        client_dedup_id: id,
        ...(amounts.value !== undefined && { price: amounts.value }),
        ...(items && { item_ids: items.map((item) => item.id) }),
      }),
  });

export const theTradeDesk = (options: Settings<typeof createTheTradeDesk>) => {
  const advertiser = options.advertiserId?.toString().trim();
  const merchant = options.merchantId?.toString().trim();
  return named({
    account: advertiser || (merchant && `merchant:${merchant}`),
    name: "the-trade-desk",
    names: {
      add_to_cart: "addtocart",
      begin_checkout: "begincheckout",
      generate_lead: "lead",
      purchase: "purchase",
      sign_up: "signup",
    },
    open: (consent) => createTheTradeDesk({ ...options, consent }),
    page: (client) => client.track({ event_name: "pageview" }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) =>
      client.track({ ...payload, event_name: event }),
  });
};

export const tiktok = (options: Settings<typeof createTikTokPixel>) =>
  named({
    account: options.pixelId,
    name: "tiktok",
    names: {
      add_to_cart: "AddToCart",
      begin_checkout: "InitiateCheckout",
      generate_lead: "SubmitForm",
      purchase: "Purchase",
      sign_up: "CompleteRegistration",
    },
    open: (consent) =>
      createTikTokPixel({
        ...options,
        clicks: false,
        consent: consent ? "grant" : "revoke",
        history: false,
        metadata: false,
        structuredData: false,
      }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.revokeConsent(),
    send: (client, { event, payload, items }, id) =>
      client.track(
        event,
        {
          ...payload,
          ...(items && {
            contents: items.map((item) => ({
              content_id: item.id,
              quantity: item.quantity ?? 1,
              ...(item.price !== undefined && { price: item.price }),
            })),
          }),
        },
        { event_id: id }
      ),
  });

export const x = (
  options: Settings<typeof createXPixel> & {
    conversions: Partial<Record<StandardName, string>>;
  }
) =>
  limited({
    account: options.pixelId,
    countsFirstPage: true,
    missing: "not_configured",
    name: "x",
    names: { ...options.conversions },
    open: (consent) =>
      createXPixel({
        ...options,
        consent,
        dataLayerTracking: false,
        matchingScope: false,
        pageMetadata: false,
      }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload, items }, id) =>
      client.event(event, {
        ...payload,
        conversion_id: id,
        ...(items && {
          contents: items.map((item) => ({
            content_id: item.id,
            num_items: item.quantity ?? 1,
          })),
        }),
      }),
  });

export const reddit = (options: Settings<typeof createRedditPixel>) =>
  named({
    account: options.pixelId,
    name: "reddit",
    names: {
      add_to_cart: "AddToCart",
      begin_checkout: "begin_checkout",
      generate_lead: "Lead",
      purchase: "Purchase",
      sign_up: "SignUp",
    },
    open: (consent) =>
      createRedditPixel({
        ...options,
        consent,
        pageMetadata: false,
        useDecimalCurrencyValues: true,
      }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
    send: (client, { event, amounts, items }, id) => {
      const details = {
        conversionId: id,
        ...(amounts.value !== undefined && { value: amounts.value }),
        ...(amounts.currency !== undefined && { currency: amounts.currency }),
        ...(amounts.order_id !== undefined && { orderId: amounts.order_id }),
        ...(items && {
          products: items.map((item) => ({
            id: item.id,
            quantity: item.quantity ?? 1,
          })),
        }),
      };
      if (
        event === "Purchase" ||
        event === "AddToCart" ||
        event === "Lead" ||
        event === "SignUp"
      ) {
        client.track(event, details);
      } else {
        client.custom(event, details);
      }
    },
  });

export const attentive = (options: Settings<typeof createAttentive>) =>
  limited({
    account: options.siteSlug,
    countsFirstPage: true,
    name: "attentive",
    names: {
      add_to_cart: "addtocart",
      begin_checkout: "checkout",
      purchase: "purchase",
    },
    open: (consent) =>
      createAttentive({ ...options, consent, products: false }),
    page: (client) => client.track("pageview"),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, amounts, items }) => {
      if (
        event === "addtocart" ||
        event === "checkout" ||
        event === "purchase"
      ) {
        client.track(event, {
          ...(amounts.value !== undefined && { cart_total: amounts.value }),
          ...(amounts.currency !== undefined && { currency: amounts.currency }),
          ...(amounts.order_id !== undefined && { orderId: amounts.order_id }),
          products: (items ?? []).map((item) => ({
            name: item.name ?? item.id,
            quantity: item.quantity ?? 1,
            sku: item.id,
            ...(item.price !== undefined && { price: item.price }),
          })),
        });
      }
    },
  });
