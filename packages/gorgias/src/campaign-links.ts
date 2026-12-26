import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";
import type { Campaign } from "./campaign-model.js";
import { services } from "./config.js";
import { keys } from "./storage.js";

const linkTime = 15 * 24 * 60 * 60_000;

const isWeb = (url: string) => /^https?:\/\//iu.test(url);
const written = /href="(?<url>[^"]*)/gu;

const noDetails: Fields = {};
const linksIn = ({ attachments, message }: Campaign) => [
  ...[...message.html.matchAll(written)].map(({ groups }) => ({
    extra: noDetails,
    url: groups?.url ?? "",
  })),
  ...attachments
    .filter(
      ({ contentType, url }) =>
        contentType === "application/productCard" && url !== ""
    )
    .map(({ extra }) => fieldsOf(extra))
    .map((extra) => ({
      extra: {
        ...(isPresent(extra.product_id) && {
          product_id: String(extra.product_id),
        }),
        ...(isPresent(extra.source) && { source: extra.source }),
      },
      url: textOf(extra.product_link) ?? "",
    })),
];

/** Whether this account counts the clicks on every link of a campaign. */
export const countsLinks = ({ account, features }: App) =>
  features.convert() && account.flag("revenue-click-tracking");

/** Swap the links of a campaign for short ones that Convert counts. */
export const shortenLinks = async (
  app: App,
  campaign: Campaign
): Promise<Campaign> => {
  const { account, features, http, identity, portal, storage } = app;
  if (!features.measures() || !account.accountId) {
    return campaign;
  }
  const details: Fields = {
    campaign_id: campaign.id,
    campaign_is_light: String(campaign.isLight ?? false),
    session_id: identity.sessionId(),
    shop_name: `${account.shopType}:${account.shopName}`,
    ...(portal.customerId && { customer_id: portal.customerId }),
    guest_id: identity.guestId(),
    ...(campaign.variant && { ab_variant: campaign.variant }),
  };
  const known = listOf(storage.getValue(keys.trackingLinks))
    .map(fieldsOf)
    .filter(
      ({ created_datetime: created }) =>
        (numberOf(created) ?? 0) > Date.now() - linkTime
    );
  const isKnown = (url: string) =>
    known.some(
      ({ meta, original_url: original }) =>
        original === url && fieldsOf(meta).campaign_id === campaign.id
    );
  const wanted = [
    ...new Map(
      linksIn(campaign)
        .filter(({ url }) => isWeb(url) && !isKnown(url))
        .map((link) => [JSON.stringify(link), link])
    ).values(),
  ];
  if (wanted.length > 0) {
    const answer = await http.send({
      body: {
        urls: wanted.map(({ extra, url }) => ({
          account_id: account.accountId,
          channel: "chat-campaign",
          meta: { ...details, ...extra },
          url,
        })),
      },
      method: "POST",
      url: `${services.convert}/shorten`,
    });
    for (const item of listOf(fieldsOf(answer.value).urls).map(fieldsOf)) {
      known.push({
        created_datetime: Date.now(),
        meta: {
          ...details,
          ...wanted.find(({ url }) => url === item.url)?.extra,
          account_id: String(account.accountId),
          channel: "chat-campaign",
        },
        original_url: item.url,
        short_url: item.short_url,
      });
    }
    storage.setValue(keys.trackingLinks, known);
  }
  const short = new Map(
    known
      .filter(({ meta }) => fieldsOf(meta).campaign_id === campaign.id)
      .map((item) => [textOf(item.original_url), textOf(item.short_url)])
  );
  return {
    ...campaign,
    attachments: campaign.attachments.map((item) => {
      const extra = fieldsOf(item.extra);
      const next = short.get(textOf(extra.product_link));
      return next
        ? { ...item, extra: { ...extra, shortened_product_link: next } }
        : item;
    }),
    message: {
      ...campaign.message,
      html: campaign.message.html.replaceAll(written, (link, url: string) => {
        const next = short.get(url);
        return next ? `href="${next}` : link;
      }),
    },
  };
};
