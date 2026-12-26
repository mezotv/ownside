import { fieldsOf, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { addQuery, withoutTokens } from "./addresses.js";
import { inDays, nowSeconds } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import type { HitSender } from "./hits.js";
import type { Site } from "./site.js";
import { hashText } from "./text.js";

export interface CatalogOptions {
  /** Where on the page the data comes from. */
  location?: string;
}
export interface StockOutItem {
  item_id: number | string;
  /** For example "en_US". */
  locale: string;
}
export interface Entry {
  item: Fields;
  key: string;
}
export interface CatalogHit {
  entries: Entry[];
  event: string;
  itemsPerHit: number;
  listKey: string;
  location: string;
  sampleRate?: number;
  storageName: string;
}

const longestHit = 512 * 1024;
const day = 24 * 60 * 60;
const empty = new Set(["", "null", "none"]);
const invalidIds = new Set(["undefined", "null", "NaN"]);
const byteLength = (value: Value) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

export const isValidId = (id: Value) =>
  (isText(id) || isNumber(id)) &&
  String(id).length > 0 &&
  String(id).length <= 128 &&
  !invalidIds.has(String(id));
export const isEmptyValue = (value: Value) =>
  value === undefined || value === null || (isText(value) && empty.has(value));
export const keyOf = (parts: Value[]) =>
  parts.map((part) => hashText(String(part))).join("_");

const warn = (text: string, event: string) =>
  debug(`Catalog hit "%s" ${text}`, LEVEL.warning, event);

const fresh = (record: Fields) =>
  Object.fromEntries(
    Object.entries(record)
      .filter(([, time]) => isNumber(time) && nowSeconds() - time < day)
      .toSorted((left, right) => Number(left[1]) - Number(right[1]))
      .slice(-1000)
  );

/** Send catalog changes. The same change goes out once a day. */
export const createCatalog = (site: Site, hits: HitSender) => {
  const { flow, settings, store } = site;
  const pending: CatalogHit[] = [];
  let isReady = false;
  const canSend = () =>
    isReady &&
    !flow.essentialOnly &&
    site.data.raw("user", "gdpr_optin") !== false;
  const describe = (hit: CatalogHit, items: Fields[]): Fields =>
    Object.fromEntries([
      ["event", hit.event],
      ["version", "1.0"],
      ["partner_name", settings.partner.pName],
      ["date", nowSeconds()],
      ["current_url", withoutTokens(location.href)],
      ["location", hit.location],
      ...(hit.sampleRate === undefined
        ? []
        : [["sample_rate", hit.sampleRate]]),
      [hit.listKey, items],
    ]);
  const split = (hit: CatalogHit, entries: Entry[]) => {
    const base = byteLength(describe(hit, []));
    const parts: Entry[][] = [];
    let part: Entry[] = [];
    let length = base;
    for (const entry of entries) {
      const size = byteLength(entry.item);
      if (base + size > longestHit) {
        warn("dropped an item larger than the hit size limit.", hit.event);
      } else {
        const isFull =
          part.length === hit.itemsPerHit || length + size + 1 > longestHit;
        if (part.length > 0 && isFull) {
          parts.push(part);
          part = [];
          length = base;
        }
        length += size + (part.length > 0 ? 1 : 0);
        part.push(entry);
      }
    }
    return part.length > 0 ? [...parts, part] : parts;
  };
  const send = (hit: CatalogHit) => {
    const record = fresh(fieldsOf(store.get(hit.storageName)));
    const seen = new Set(Object.keys(record));
    const unsent = hit.entries.filter(({ key }) => {
      const isNew = !seen.has(key);
      seen.add(key);
      return isNew;
    });
    const parts = split(hit, unsent);
    if (parts.length === 0) {
      return;
    }
    const url = addQuery(site.hosts.hit, [
      ["partner", settings.partner.pName],
      ["event", hit.event],
    ]);
    for (const part of parts) {
      hits.send(
        describe(
          hit,
          part.map(({ item }) => item)
        ),
        url
      );
      for (const { key } of part) {
        record[key] = nowSeconds();
      }
    }
    store.set(hit.storageName, fresh(record), { expires: inDays(1) });
  };
  const submit = (hit: CatalogHit) => {
    if (hit.entries.length === 0) {
      return false;
    }
    if (canSend()) {
      send(hit);
    } else {
      pending.push(hit);
    }
    return true;
  };
  return {
    locationOf: (options: CatalogOptions | undefined) =>
      options?.location || "unknown",
    start() {
      isReady = true;
      if (canSend()) {
        for (const hit of pending.splice(0)) {
          send(hit);
        }
      }
    },
    /** Tell Insider that products are sold out. */
    stockOut(items: StockOutItem[], options?: CatalogOptions) {
      const event = "product_stock_out";
      if (!Array.isArray(items)) {
        warn("expects an array of items.", event);
        return false;
      }
      const entries = items.flatMap((item): Entry[] => {
        const isValid =
          Boolean(item) &&
          isValidId(item.item_id) &&
          isText(item.locale) &&
          !isEmptyValue(item.locale);
        if (!isValid) {
          warn("dropped an invalid item.", event);
          return [];
        }
        return [
          {
            item: Object.fromEntries([
              ["item_id", item.item_id],
              ["locale", item.locale],
            ]),
            key: keyOf([item.item_id, item.locale]),
          },
        ];
      });
      return submit({
        entries,
        event,
        itemsPerHit: 50,
        listKey: "items",
        location: options?.location || "unknown",
        storageName: "ins-product-stock-out-sent",
      });
    },
    submit,
    warn,
  };
};
export type Catalog = ReturnType<typeof createCatalog>;
