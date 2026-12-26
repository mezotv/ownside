import { fieldsOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createAttributes } from "./attributes.js";
import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { DAY, HOUR, inDays, inFuture, MINUTE } from "./clock.js";
import { EVENTS } from "./events.js";
import { NAMES, SMS_PREFIX, WHATSAPP_PREFIX } from "./names.js";
import type { Resolver } from "./resolver.js";
import type { Site } from "./site.js";
import type { Triggers } from "./triggers.js";

const products = ["whatsapp-business", "mobile-messaging"];
const whatsApp = 62;
const sms = 76;
const mercury = "v1/mercury/";
const gonzales = "v1/gonzales/";
/** What the messages of an account do. */
const KIND = { automated: 3, cart: 5, order: 1, reminder: 2, smsCart: 1 };

const idsOf = (list: Fields[]) =>
  JSON.stringify(list.map(({ id }) => id).toSorted());

/** Ask Insider to send messages, and to take them back when they are no longer needed. */
export const createMessagingCampaigns = (site: Site, campaigns: Campaigns) => {
  const { bus, hosts, network, rules, settings, shop, signal, store } = site;
  const partnerName = settings.partner.pName;
  const attributes = createAttributes(site);
  /** Only the first campaign of a kind follows the cart. */
  const followed = new Set<string>();

  const post = (
    path: string,
    body: Fields,
    receive?: (reply: Fields) => void
  ) =>
    network.postJson(
      hosts.carrier + path,
      { ...body, partner: partnerName },
      { headers: { partner: partnerName } },
      ({ text }) => {
        const reply = parseFields(text);
        if (reply) {
          receive?.(reply);
        }
      }
    );
  const followCart = (kind: string, task: () => void) => {
    if (!followed.has(kind)) {
      followed.add(kind);
      bus.on(signal, EVENTS.cartAmount, task);
    }
  };
  const language = () => rules("getLang") ?? "default";
  const cartQuantity = () =>
    Number(fieldsOf(store.get(NAMES.cartProducts)).totalQuantity) || 0;

  /** What the browser remembers about one campaign. */
  const recordOf = (campaign: CampaignSettings, prefix: string) => {
    const name = prefix + campaign.id;
    return {
      get: () => fieldsOf(store.get(name)),
      update: (changes: Fields) =>
        store.update(name, changes, campaigns.expiry(campaign)),
    };
  };
  type StoredCampaign = ReturnType<typeof recordOf>;
  const setStatus = (stored: StoredCampaign, status: boolean) =>
    stored.update({
      message: { status },
      ...("joDa" in stored.get() && { joDa: null }),
    });
  const isSent = (stored: StoredCampaign) =>
    Boolean(fieldsOf(stored.get().message).status);

  /** Compare the cart with the one that the last message was about. */
  const readCart = (stored: StoredCampaign) => {
    const { cart } = shop;
    const known = stored.get().productList;
    if (!Array.isArray(known)) {
      stored.update({ productList: cart });
      return { hasChanged: false, list: cart };
    }
    const hasChanged = idsOf(known.map(fieldsOf)) !== idsOf(cart);
    if (hasChanged) {
      stored.update({ productList: cart });
    }
    return { hasChanged, list: cart };
  };
  const isCartGone = () =>
    Boolean(rules("isOnAfterPaymentPage")) ||
    (Boolean(rules("isOnCartPage")) && !rules("getPaidProducts")?.length) ||
    !(rules.amount("getCartCount") > 0);
  const describeCart = (list: Fields[]): Fields => ({
    language: language(),
    productList: JSON.stringify(list),
    userAttributes: JSON.stringify(attributes.all()),
  });

  const optIn = () => fieldsOf(store.get(NAMES.whatsApp));
  const smsOptIn = () => fieldsOf(store.get(NAMES.sms));
  const saveOptIn = (data: Fields) =>
    store.update(NAMES.whatsApp, data, inDays(365));
  const isOptedIn = () => {
    const known = optIn();
    return "phoneNumber" in known && Boolean(known.isOptedIn);
  };
  const phoneNumber = () => optIn().phoneNumber || "";
  const userId = () => optIn().userId || site.visitor.id;
  const describeVisitor = () =>
    JSON.stringify(attributes.all({ purchaseId: rules("getOrderId") ?? "" }));

  /** Send a WhatsApp message to visitors who agreed to that. */
  const sendWhatsApp = (
    campaign: CampaignSettings,
    path: string,
    payload: Fields,
    prefix = "ins-undefined"
  ) => {
    const send = (body: Fields) => {
      post(path, {
        campaignId: campaign.id,
        partnerName,
        phoneNumber: "",
        userId: userId(),
        ...body,
      });
      recordOf(campaign, WHATSAPP_PREFIX).update({
        isMessageReset: false,
        isMessageSent: true,
        sentTimeExpiration: inFuture(DAY),
      });
      // Insider keeps the status of most campaigns under this name.
      setStatus(recordOf(campaign, prefix), true);
    };
    if (Number(optIn().nextCheck) > Date.now() / 1000) {
      if (isOptedIn()) {
        send(payload);
      }
      return;
    }
    post(
      `${mercury}user/check-opt-in-status`,
      {
        language: language(),
        partnerName,
        phoneNumber: phoneNumber(),
        userId: userId(),
      },
      ({ data, status }) => {
        const answer = fieldsOf(data);
        saveOptIn(answer);
        if (status) {
          send({
            ...payload,
            phoneNumber: payload.phoneNumber || answer.phoneNumber,
          });
        }
      }
    );
  };

  const show = {
    automated(
      campaign: CampaignSettings,
      resolver: Resolver,
      triggers: Triggers
    ) {
      const stored = recordOf(campaign, WHATSAPP_PREFIX);
      const reset = () => {
        if (!stored.get().isMessageReset && cartQuantity() > 0) {
          post(`${mercury}message/automated/reset`, {
            campaignId: campaign.id,
            language: language(),
            partnerName,
            phoneNumber: phoneNumber(),
            userId: userId(),
          });
          stored.update({ isMessageReset: true });
        }
      };
      followCart("automated", reset);
      if (Number(stored.get().sentTimeExpiration || 0) >= Date.now()) {
        reset();
        return;
      }
      triggers.show(campaign, () => {
        if (resolver.matches(campaign)) {
          sendWhatsApp(campaign, `${mercury}message/automated/set`, {
            language: language(),
            phoneNumber: phoneNumber(),
            userAttributes: describeVisitor(),
          });
        }
      });
    },
    cart(campaign: CampaignSettings) {
      const stored = recordOf(campaign, WHATSAPP_PREFIX);
      const path = `${mercury}message/hook/cart-abandonment/`;
      const compare = () => {
        const { hasChanged, list } = readCart(stored);
        if (isSent(stored) && isCartGone()) {
          post(`${path}reset`, {
            campaignId: campaign.id,
            partnerName,
            phoneNumber: phoneNumber(),
            userId: userId(),
          });
          setStatus(stored, false);
        } else if (list.length > 0 && hasChanged) {
          sendWhatsApp(
            campaign,
            `${path}set`,
            { ...describeCart(list), phoneNumber: phoneNumber() },
            WHATSAPP_PREFIX
          );
        }
      };
      followCart("cart", compare);
      compare();
    },
    /** Confirm an order, and tell Insider if the visitor has a new ID. */
    order(campaign: CampaignSettings) {
      const stored = recordOf(campaign, WHATSAPP_PREFIX);
      if (rules("isOnAfterPaymentPage") && !stored.get().isMessageSent) {
        sendWhatsApp(campaign, `${mercury}message/purchase-confirmation/set`, {
          ...optIn(),
          userAttributes: describeVisitor(),
        });
      }
      const known = optIn();
      const { id } = site.visitor;
      if (isOptedIn() && known.userId !== id) {
        post(`${mercury}user/update`, {
          ...known,
          oldUserId: known.userId,
          partnerName,
          userId: id,
        });
        saveOptIn({ ...known, partner: partnerName, userId: id });
      }
    },
    reminder(campaign: CampaignSettings) {
      const stored = recordOf(campaign, WHATSAPP_PREFIX);
      if (
        parseFields(campaign.campaignSettings) &&
        !stored.get().isMessageSent
      ) {
        sendWhatsApp(campaign, `${mercury}message/reminder/set`, {
          eventTimeZoneOffset: (new Date().getTimezoneOffset() * MINUTE) / HOUR,
          phoneNumber: phoneNumber(),
          userAttributes: describeVisitor(),
        });
      }
    },
    smsCart(campaign: CampaignSettings) {
      const stored = recordOf(campaign, SMS_PREFIX);
      const path = `${gonzales}mobile-messaging/cart-abandonment/message/`;
      const send = (action: "reset" | "set", more: Fields = {}) => {
        post(path + action, {
          campaignId: campaign.id,
          partnerName,
          phoneNumber: smsOptIn().phoneNumber || "",
          userId: site.visitor.id,
          ...more,
        });
        setStatus(stored, action === "set");
      };
      const compare = () => {
        if (isSent(stored) && isCartGone()) {
          send("reset");
          return;
        }
        const { hasChanged, list } = readCart(stored);
        const visitor = smsOptIn();
        const isRefused = "isOptedIn" in visitor && !visitor.isOptedIn;
        if (!hasChanged || list.length === 0 || isRefused) {
          return;
        }
        if (visitor.isOptedIn) {
          send("set", describeCart(list));
          return;
        }
        post(
          `${gonzales}user/check-sms-opt-in-status`,
          { partnerName, userId: site.visitor.id },
          ({ data, status }) => {
            if (status) {
              store.update(NAMES.sms, fieldsOf(data), inDays(1));
              send("set", describeCart(list));
            }
          }
        );
      };
      followCart("smsCart", compare);
      compare();
    },
  };

  /** Some messages belong to a page or to a cart. The others have no rule. */
  const suitsPage = (campaign: CampaignSettings, resolver: Resolver) => {
    if (campaign.pt === whatsApp && campaign.campaignTypeId === KIND.order) {
      return Boolean(
        rules("isOnProductPage") ||
        rules("isOnAfterPaymentPage") ||
        rules("isOnCartPage")
      );
    }
    if (
      campaign.pt === whatsApp &&
      campaign.campaignTypeId === KIND.automated
    ) {
      return resolver.matches(campaign) || cartQuantity() > 0;
    }
    return campaign.pt === whatsApp || campaign.pt === sms;
  };
  const start = (
    campaign: CampaignSettings,
    resolver: Resolver,
    triggers: Triggers
  ) => {
    const { campaignTypeId: kind, pt } = campaign;
    if (pt === sms) {
      if (kind === KIND.smsCart) {
        show.smsCart(campaign);
      }
      return;
    }
    if (kind === KIND.order) {
      show.order(campaign);
    } else if (kind === KIND.reminder) {
      show.reminder(campaign);
    } else if (kind === KIND.automated) {
      show.automated(campaign, resolver, triggers);
    } else if (kind === KIND.cart) {
      show.cart(campaign);
    }
  };
  return {
    showAll(resolver: Resolver, triggers: Triggers) {
      const list = resolver.resolve(
        settings.campaigns.messagingSuite,
        products,
        {
          isForEveryone: true,
          matches: (campaign) => suitsPage(campaign, resolver),
        }
      );
      for (const campaign of list) {
        start(campaign, resolver, triggers);
      }
    },
  };
};
export type MessagingCampaigns = ReturnType<typeof createMessagingCampaigns>;
