import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";

import type { Parcel } from "./deliver.js";
import { day } from "./numbers.js";
import { randomText } from "./random.js";
import type { Store } from "./store.js";

export const parcelLifetime = 7 * day;
const name = "unsentEvents";
const place = { localOnly: true };

const toFields = (parcel: Parcel): Fields => ({
  JZB: parcel.jzb,
  auth: parcel.signature,
  beacon: parcel.beacon,
  eventLength: parcel.size,
  params: parcel.parameters,
  ts: parcel.time,
});
const toParcel = (beacon: string, fields: Fields): Parcel | undefined => {
  const { JZB: jzb, auth, eventLength, params, ts } = fields;
  if (!isText(jzb) || !isNumber(ts)) {
    return;
  }
  const { jwt, signingKeyName } = fieldsOf(auth);
  return {
    beacon,
    jzb,
    parameters: fieldsOf(params),
    signature:
      isText(jwt) && isText(signingKeyName)
        ? { jwt, signingKeyName }
        : undefined,
    size: isNumber(eventLength) ? eventLength : jzb.length,
    time: ts,
  };
};

/** Keep parcels that a page could not send, and hand them to the next page. */
export const createUnsentParcels = (store: Store) => {
  const page = randomText(8);
  const waiting = new Map<string, Parcel[]>();
  for (const saved of Object.values(
    parseFields(store.read(name, place)) ?? {}
  )) {
    for (const [beacon, items] of Object.entries(fieldsOf(saved))) {
      const known = waiting.get(beacon) ?? [];
      for (const item of listOf(items)) {
        const parcel = isFields(item) ? toParcel(beacon, item) : undefined;
        const repeated = known.some(
          (other) => other.jzb === parcel?.jzb && other.time === parcel.time
        );
        if (parcel && !repeated) {
          known.push(parcel);
        }
      }
      waiting.set(beacon, known);
    }
  }
  store.clear(name, place);
  return {
    /** Delete what pages kept. */
    forget: () => store.clear(name, place),
    save(parcels: Parcel[]) {
      const recent = parcels.filter(
        ({ time }) => time > Date.now() - parcelLifetime
      );
      const own: Record<string, Fields[]> = {};
      for (const parcel of recent) {
        (own[parcel.beacon] ??= []).push(toFields(parcel));
      }
      const others = parseFields(store.read(name, place)) ?? {};
      const next = recent.length > 0 ? { ...others, [page]: own } : others;
      if (Object.keys(next).length > 0) {
        store.write(name, JSON.stringify(next), {
          ...place,
          lifetime: parcelLifetime,
        });
      }
    },
    /** The parcels that earlier pages left for an endpoint. */
    take(beacon: string) {
      const found = waiting.get(beacon) ?? [];
      waiting.delete(beacon);
      return found;
    },
  };
};
export type UnsentParcels = ReturnType<typeof createUnsentParcels>;
