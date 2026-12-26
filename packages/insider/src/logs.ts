import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageLocation, pageReferrer } from "./addresses.js";
import type { Campaigns } from "./campaigns.js";
import { nowSeconds } from "./clock.js";
import { EVENTS } from "./events.js";
import type { Site } from "./site.js";
import { encodeText } from "./text.js";

/** The kinds of logs. Insider sends the abbreviations. */
export const LOG = {
  campaign: "c",
  custom: "cu",
  eureka: "eup_v2",
  goal: "gb",
  mailRecommendations: "mrl",
  messaging: "mms",
  push: "w",
  pushSales: "wps",
  pushSubscriber: "wpsubs",
  segment: "cs",
  story: "isl",
  whatsApp: "was",
} as const;
export type LogType = (typeof LOG)[keyof typeof LOG];

export interface SendOptions {
  /** Deliver the log even if the visitor leaves the page. */
  keepAlive?: boolean;
  /** A log that is too large for an address may then get lost with the page. */
  pixelOnly?: boolean;
  url?: string;
}

const longestAddress = 16_000;
const longestBody = 64_000;
const byteLength = (text: string) =>
  encodeURI(text).replaceAll(/%[\dA-F]{2}/gu, "_").length;

/** Write the logs that Insider's reports are made of. */
export const createLogs = (site: Site, campaigns: Campaigns) => {
  const { bus, currencies, device, flow, network, rules, session, shop } = site;
  const base = (): Fields => {
    const from = pageReferrer() || pageLocation();
    return Object.fromEntries([
      ["ref", from],
      ["referer", from],
      ["userId", site.visitor.id],
      ["platform", device.platform],
    ]);
  };
  /** Without marketing consent, Insider marks the logs. */
  const marked = (payload: Fields): Fields => {
    const field = ["salesType", "logType", "type"].find(
      (name) => payload[name]
    );
    return flow.analyticsOnly && field
      ? { ...payload, [field]: `anonymous-${String(payload[field])}` }
      : payload;
  };
  const queryOf = (type: LogType, payload: Fields | Fields[]) =>
    [
      ["p", encodeText(JSON.stringify(payload))],
      ["t", type],
      ["pn", site.settings.partner.pName],
    ]
      .map(([name, value = ""]) => `${name}=${encodeURIComponent(value)}`)
      .join("&");
  const sender = {
    deliver(type: LogType, payload: Fields | Fields[], options: SendOptions) {
      const { url = site.hosts.logs } = options;
      const data = queryOf(type, payload);
      const address = `${url}?${data}`;
      const isLarge = byteLength(address) > longestAddress;
      if (isLarge && Array.isArray(payload) && payload.length > 1) {
        sender.split(type, payload, options);
        return;
      }
      const keepsAlive = options.keepAlive && !(isLarge && options.pixelOnly);
      if (isLarge && url === site.hosts.defaultLogs) {
        const isSent =
          keepsAlive &&
          data.length <= longestBody &&
          network.beacon(url, new URLSearchParams(data));
        if (!isSent) {
          network.post(url, { body: data });
        }
      } else if (!(keepsAlive && network.beacon(address))) {
        network.pixel(address);
      }
      bus.dispatch(EVENTS.logSent, payload);
    },
    /** Send as many entries as fit, then the others. */
    split(type: LogType, payload: Fields[], options: SendOptions) {
      const fits = (count: number) =>
        byteLength(
          `${options.url ?? site.hosts.logs}?${queryOf(type, payload.slice(0, count))}`
        ) <= longestAddress;
      let count = payload.length - 1;
      while (count > 1 && !fits(count)) {
        count -= 1;
      }
      sender.deliver(type, payload.slice(0, count), options);
      // Insider takes the entries that did not fit from the end.
      sender.deliver(type, payload.slice(count).toReversed(), options);
    },
  };
  const logs = {
    base,
    /** The money that the visitor's cart is worth. */
    price: (): Fields => {
      const amount = shop.cartAmount;
      return {
        convertedCurrency: currencies.preferred,
        convertedPrice: amount,
        originalCurrency: shop.currency,
        originalPrice: currencies.convert(
          shop.cartNumber,
          currencies.preferred,
          shop.currency
        ),
      };
    },
    sale: (): Fields => ({
      orderId: rules("isOnAfterPaymentPage") ? rules("getOrderId") : "",
      paidProducts: JSON.stringify(shop.paid),
    }),
    send(type: LogType, payload: Fields, options: SendOptions = {}) {
      sender.deliver(type, { ...base(), ...marked(payload) }, options);
    },
    /** Log a step of a campaign of the page editor. */
    sendCustom(payload: Fields & { campId: string }, options?: SendOptions) {
      const { isRedirect = false, ...other } = fieldsOf(
        payload.otherProperties
      );
      const isRepeated =
        payload.type === "join" && campaigns.status(payload.campId).joined;
      logs.send(
        LOG.custom,
        {
          ...logs.price(),
          ...logs.visit(payload.campId),
          ...logs.sale(),
          ...payload,
          customSubId: payload.customSubId || "N/A",
          other: payload.other || "",
          ...(payload.otherProperties !== undefined && {
            otherProperties: other,
          }),
          productType: "custom",
          ...(isRepeated && { type: "engage" }),
        },
        { ...options, keepAlive: options?.keepAlive || Boolean(isRedirect) }
      );
    },
    /** Send several logs of one kind in as few requests as possible. */
    sendList(type: LogType, payloads: Fields[], options: SendOptions = {}) {
      const start = base();
      sender.deliver(
        type,
        payloads.map((payload) => ({ ...start, ...payload })),
        options
      );
    },
    visit(id: string): Fields {
      const known = campaigns.storage(id);
      return known
        ? {
            salesSesId: known.salesSesId || "",
            salesSesTime: `${String(known.salesSesTime)}-${nowSeconds()}`,
            sessionId: encodeText(session.id ?? ""),
          }
        : {};
    },
  };
  return logs;
};
export type Logs = ReturnType<typeof createLogs>;
