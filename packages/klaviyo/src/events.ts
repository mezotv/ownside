import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";

import { fetchJson, jsonHeaders } from "./api.js";

const area = "localStorage";
const pageKey = "kl-post-identification-sync";
const shopKey = `${pageKey}-shopify`;
const batch = 1000;
const services = new Set(["klaviyo", "shopify"]);

const emailFormat = /^[^\s"(),:;<>@[\]\\]+@(?:[\dA-Za-z-]+\.)+[A-Za-z]{2,}$/u;
const phoneFormat = /^\+?[1-9]\d{1,14}$/u;

const read = (key: string) => listOf(parseValue(readStorage(area, key)));
const write = (key: string, events: Fields["key"][]) =>
  writeStorage(area, key, JSON.stringify(events));

/** Keep an event until the visitor is known. A full store loses its oldest events. */
export const cacheEvent = (name: string, properties: Fields = {}) => {
  const time = properties.time || new Date().toISOString();
  const events = [...read(pageKey), { name, properties, time }];
  while (events.length > 0 && !write(pageKey, events)) {
    events.shift();
  }
};

/** Forget the events that still wait for an identity. */
export const clearCachedEvents = () => {
  for (const key of [pageKey, shopKey]) {
    writeStorage(area, key, null);
  }
};

/** The identifiers that Klaviyo accepts with cached events. */
export const formatCachedProfile = (identity: Fields): Fields => {
  const email = [identity.email, identity.$email]
    .map(textOf)
    .findLast((value) => value && emailFormat.test(value));
  const phone = textOf(identity.$phone_number);
  const { $anonymous, $exchange_id: token, $id, id } = identity;
  return {
    ...(token && { _kx: token }),
    ...(email && { email }),
    ...(phone && phoneFormat.test(phone) && { phone_number: phone }),
    ...($id && { external_id: $id }),
    ...(id && { id }),
    ...($anonymous && { anonymous_id: $anonymous }),
  };
};

const formatEvent = (event: Fields, extra: Fields) => {
  const { name, properties, ...rest } = event;
  const own = fieldsOf(properties);
  const { service, ...others } = { ...own, ...extra };
  const id = textOf(own.$event_id);
  return {
    attributes: {
      metric: {
        data: {
          attributes: {
            name,
            ...(services.has(textOf(service) ?? "") && { service }),
          },
          type: "metric",
        },
      },
      ...rest,
      ...(id && { unique_id: id }),
      properties: {
        ...others,
        ...(own.anonymous_backfill_source !== undefined && {
          anonymous_backfill_source: own.anonymous_backfill_source,
        }),
      },
    },
    type: "event",
  };
};

export interface CachedDelivery {
  company: string;
  extra: Fields;
  /** Returns false once the stored events belong to somebody else. */
  isCurrent: () => boolean;
  profile: Fields;
  relationships: Fields;
  signal: AbortSignal;
}

const sendFrom = async (
  key: string,
  delivery: CachedDelivery
): Promise<void> => {
  const { company, extra, profile, relationships, signal } = delivery;
  const events = read(key).filter(isFields).slice(0, batch);
  if (signal.aborted || !delivery.isCurrent() || events.length === 0) {
    return;
  }
  const response = await fetchJson(
    signal,
    `https://a.klaviyo.com/client/event-bulk-create/?company_id=${company}`,
    {
      body: JSON.stringify({
        data: {
          attributes: {
            events: {
              data: events.map((event) => formatEvent(event, extra)),
            },
            profile: { data: { attributes: profile, type: "profile" } },
          },
          relationships,
          type: "event-bulk-create",
        },
      }),
      headers: jsonHeaders("2025-01-15"),
      method: "POST",
    }
  );
  // A failing server gets the events again after the next identification.
  if (response.status >= 500 || !delivery.isCurrent()) {
    return;
  }
  write(key, read(key).slice(events.length));
  return sendFrom(key, delivery);
};

export const sendCachedEvents = async (delivery: CachedDelivery) => {
  await sendFrom(pageKey, delivery);
  await sendFrom(shopKey, delivery);
};
