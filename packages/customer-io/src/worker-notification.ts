import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import type { NotificationDetails } from "./worker-scope.js";

export interface PushButton {
  action: string;
  title: string;
  url?: string | undefined;
}
/** What a notification remembers until somebody clicks it. */
export interface PushData {
  actions: PushButton[];
  custom_data?: Value;
  delivery_id: string;
  device_id: string;
  link?: string | undefined;
  track_url?: string | undefined;
}

export const secureUrl = (value: Value, base?: string) => {
  if (!isText(value) || !value.trim() || !URL.canParse(value, base)) {
    return;
  }
  const { href, protocol } = new URL(value, base);
  return protocol === "https:" ? href : undefined;
};

/** At most two buttons. Those with a wrong name, text or address are left out. */
const readButtons = (value: Value) => {
  const buttons: PushButton[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const { action, title, url } = fieldsOf(entry);
    const text = textOf(title)?.replaceAll(/^[\s\u0085]+|[\s\u0085]+$/gu, "");
    if (
      buttons.length < 2 &&
      isText(action) &&
      /^[\w-]{1,32}$/u.test(action) &&
      action === action.toLowerCase() &&
      text &&
      [...text].length <= 32 &&
      !buttons.some((button) => button.action === action) &&
      (url === undefined || secureUrl(url))
    ) {
      buttons.push({ action, title: text, url: textOf(url) });
    }
  }
  return buttons;
};

const readVibration = (value: Value) =>
  (Array.isArray(value) ? value : [value])
    .map(Number)
    .filter((part) => Number.isInteger(part) && part >= 0)
    .map((part) => Math.min(part, 4_294_967_295));

const directions = ["auto", "ltr", "rtl"] as const;
const readOptions = (payload: Fields) => {
  const { dir, lang, renotify, requireInteraction, silent } = payload;
  const { tag, timestamp, vibrate } = payload;
  const options: NotificationDetails = {};
  const direction = directions.find((name) => name === dir);
  if (direction) {
    options.dir = direction;
  }
  if (lang !== undefined) {
    options.lang = String(lang);
  }
  if (requireInteraction !== undefined) {
    options.requireInteraction = Boolean(requireInteraction);
  }
  if (silent !== undefined) {
    options.silent = Boolean(silent);
  }
  if (tag !== undefined) {
    options.tag = String(tag);
  }
  // Browsers refuse to alert again for a notification without a tag.
  if (renotify !== undefined && options.tag) {
    options.renotify = Boolean(renotify);
  }
  const time = Number(timestamp);
  if (timestamp !== undefined && Number.isSafeInteger(time) && time >= 0) {
    options.timestamp = time;
  }
  if (!options.silent && vibrate !== undefined) {
    options.vibrate = readVibration(vibrate);
  }
  return options;
};

export interface PushNotification {
  badgeCount: Value;
  data: PushData;
  options: NotificationDetails;
  title: string;
}
/** Read a push. Other senders' messages belong to other handlers. */
export const readPush = (payload: Value): PushNotification | undefined => {
  if (!isFields(payload)) {
    return undefined;
  }
  const delivery = textOf(payload["CIO-Delivery-ID"]);
  const device = textOf(payload["CIO-Delivery-Token"]);
  if (!delivery || !device) {
    return undefined;
  }
  const actions = readButtons(payload.actions);
  const data: PushData = {
    actions,
    delivery_id: delivery,
    device_id: device,
    link: textOf(payload.link),
    track_url: secureUrl(payload.track_url) && textOf(payload.track_url),
  };
  if (payload.custom_data !== undefined) {
    data.custom_data = payload.custom_data;
  }
  const texts = Object.fromEntries(
    ["badge", "body", "icon", "image"].flatMap((name) =>
      isPresent(payload[name]) ? [[name, String(payload[name])]] : []
    )
  );
  return {
    badgeCount: payload.app_badge,
    data,
    options: {
      ...readOptions(payload),
      ...texts,
      actions: actions.map(({ action, title }) => ({ action, title })),
      data,
    },
    title: textOf(payload.title) || "Customer.io",
  };
};

/** Read what a notification remembered. */
export const readPushData = (value: Value): PushData | undefined => {
  const fields = fieldsOf(value);
  const { custom_data, delivery_id: delivery, device_id: device } = fields;
  return isText(delivery) && delivery && isText(device) && device
    ? {
        actions: readButtons(fields.actions),
        custom_data,
        delivery_id: delivery,
        device_id: device,
        link: textOf(fields.link),
        track_url: textOf(fields.track_url),
      }
    : undefined;
};
