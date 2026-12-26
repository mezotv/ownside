import { tryBeacon } from "@ownside/core/transport";
import type { Fields } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { Signature } from "./signed-metadata.js";
import { version } from "./version.js";

/** The longest encoded data that goes into an address. */
export const longestUrlData = 1900;
export const longestBody = 65_536;
export const longestField = 2000;

/** Whether a question to the server travels as a body instead of in the address. */
export const postsData = (
  config: Config,
  jzb: string,
  signature: Signature | undefined
) => {
  const size = jzb.length + (signature ? JSON.stringify(signature).length : 0);
  return (
    size > longestUrlData ||
    signature !== undefined ||
    config.flag("sendEventsWithPostOnly")
  );
};

/** Events that travel together. */
export interface Parcel {
  beacon: string;
  jzb: string;
  parameters: Fields;
  signature?: Signature | undefined;
  size: number;
  time: number;
  /** The types of its events. Parcels of earlier pages have none. */
  types?: string[];
}
export const dataAddress = (
  host: string,
  path: string,
  apiKey: string,
  parameters: Fields
) => {
  const query = Object.entries(parameters)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${String(value)}`)
    .join("&");
  return `${host}/data/${path}/${apiKey}${query ? `?${query}` : ""}`;
};
export const loadPicture = (address: string) => {
  const { promise, reject, resolve } = Promise.withResolvers<Event>();
  const picture = new Image();
  picture.addEventListener("load", resolve, { once: true });
  picture.addEventListener(
    "error",
    () => reject(new Error("The request failed")),
    { once: true }
  );
  picture.src = address;
  return promise;
};
const checked = async (response: Promise<Response>) => {
  const { ok, status } = await response;
  if (!ok) {
    throw new Error(`Received status code ${status}`);
  }
};
export const postJson = (address: string, body: string) =>
  checked(
    fetch(address, {
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      method: "POST",
    })
  );

interface DeliveryOptions {
  config: Config;
  host: () => string;
}
/** Send a parcel in the address when it is short, or else as JSON. */
export const createDelivery = ({ config, host }: DeliveryOptions) => {
  const addressOf = (apiKey: string, parcel: Parcel, posted: boolean) =>
    dataAddress(host(), `${parcel.beacon}.gif`, apiKey, {
      ct: Date.now(),
      v: version,
      ...(posted ? { s: parcel.jzb.length } : { jzb: parcel.jzb }),
      ...parcel.parameters,
      ...(posted ? undefined : parcel.signature),
    });
  return (apiKey: string, parcel: Parcel, leaving: boolean) => {
    const short =
      parcel.size <= longestUrlData && !config.flag("sendEventsWithPostOnly");
    if (short) {
      const address = addressOf(apiKey, parcel, false);
      return leaving || parcel.signature
        ? checked(fetch(address, { keepalive: true }))
        : loadPicture(address);
    }
    if (parcel.size > longestBody) {
      return Promise.resolve();
    }
    const address = addressOf(apiKey, parcel, true);
    const body = JSON.stringify({ events: parcel.jzb, ...parcel.signature });
    try {
      return postJson(address, body);
    } catch {
      return tryBeacon(address, body)
        ? Promise.resolve()
        : Promise.reject(new Error("The request failed"));
    }
  };
};
export type Deliver = ReturnType<typeof createDelivery>;
