import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import {
  isFields,
  isNumber,
  isPresent,
  listOf,
  parseFields,
  parseValue,
} from "@ownside/core/values";

import { seconds } from "./identity.js";

const area = "localStorage";
const viewedKey = "__kla_viewed";
const reviewsKey = "__kla_viewed_reviewed_items";
const most = 20;
const lifetime = 30 * 86_400;

type Entry = [item: Fields, views: number];
const readEntry = (value: Value): Entry | undefined => {
  const [item, views] = listOf(value);
  return isFields(item) ? [item, isNumber(views) ? views : 1] : undefined;
};
const viewedAt = ([item]: Entry) =>
  isNumber(item.LastViewedDate) ? item.LastViewedDate : 0;

const readEntries = (now: number) => {
  const entries = listOf(parseValue(readStorage(area, viewedKey)))
    .map(readEntry)
    .filter(isPresent);
  const latest = Math.max(0, ...entries.map(viewedAt));
  return latest + lifetime < now ? [] : entries;
};

/** Keep Shopify product metafields of viewed items for review forms. */
const saveReviews = (item: Fields, entries: Entry[], isNew: boolean) => {
  const reviews = isNew ? {} : parseFields(readStorage(area, reviewsKey));
  const all: Fields = { ...reviews };
  if (item.metafields) {
    all[String(item.ItemId)] = item.metafields;
  }
  const shown = new Set(entries.map(([entry]) => String(entry.ItemId)));
  const current = Object.entries(all).filter(([id]) => shown.has(id));
  writeStorage(area, reviewsKey, JSON.stringify(Object.fromEntries(current)));
};

export const clearViewedItems = () => {
  writeStorage(area, viewedKey, null);
  writeStorage(area, reviewsKey, null);
};

/** Count a product view and return the products by number of views. */
export const saveViewedItem = (item: Fields): Fields[] => {
  const now = seconds();
  const stored = readEntries(now);
  const { metafields, ...details } = item;
  const seen = stored.some(([entry]) => entry.ItemId === item.ItemId);
  const entries = seen
    ? stored.map(([entry, views]): Entry =>
        entry.ItemId === item.ItemId
          ? [{ ...entry, LastViewedDate: now }, views + 1]
          : [entry, views]
      )
    : [[{ ...details, LastViewedDate: now }, 1] satisfies Entry, ...stored];
  const latest = entries.slice(0, most);
  if ("Shopify" in window) {
    saveReviews({ ...item, metafields }, latest, stored.length === 0);
  }
  const isCurrent = ([entry]: Entry) => Number(entry.ItemId === item.ItemId);
  latest.sort(
    (first, second) =>
      second[1] - first[1] || isCurrent(second) - isCurrent(first)
  );
  writeStorage(area, viewedKey, JSON.stringify(latest));
  return latest.map(([entry, views]) => ({ ...entry, Views: views }));
};
