import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Store } from "./store.js";
import { day } from "./store.js";
import type { LiveIntentClient, Location, Rb2bOptions } from "./types.js";

const publisherId = 72_731;
const speedAddress =
  "https://a.usbrowserspeed.com/cs?pid=3f6274bd78546e52bd181ff7e115b9515c2959f882a0f0fc2c1603e3fc9a0c9d";
const alocdnAddress = "https://alocdn.com/c/vn3d8u2u/a/xtarget/p.json";
const locationFields =
  "proxy,hosting,isp,lat,long,zip,city,region,status,country,timezone,regionName,countryCode";
const timeout = 3000;
const month = 30 * day;

const load = async (
  signal: AbortSignal,
  address: string,
  init: RequestInit = {}
) => {
  const response = await fetch(address, { signal, ...init });
  return parseFields(await response.text());
};

const digest = /^(?:[\da-f]{32}|[\da-f]{64})$/iu;
/** Digests that partners or links in emails gave for this visitor. */
export const digests = (store: Store): Fields => {
  const values = {
    fxf_md5: store.readEncoded("_reb2bfxf"),
    li_md5: store.readEncoded("_reb2bli"),
    li_sha256: store.readEncoded("_reb2bsha"),
    rb2b_md5: store.readEncoded("_reb2bec"),
    td_md5: store.readEncoded("_reb2btd"),
  };
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => digest.test(value ?? ""))
  );
};
export const hasDigest = (store: Store) =>
  Object.entries(digests(store)).some(
    ([name, value]) => name !== "li_sha256" && String(value).length === 32
  );

export interface Place {
  /** Whether the visitor is in the United States. */
  inside: boolean;
  /** Whether the visitor uses a proxy or a hosting company's network. */
  proxy: boolean;
}
const place = ({ countryCode, hosting, proxy }: Location): Place => ({
  inside: countryCode === "US",
  proxy: proxy === true || hosting === true,
});
export const savedLocation = (store: Store) => {
  const text = store.read("_reb2bgeo");
  try {
    return text ? parseFields(decodeURIComponent(text)) : undefined;
  } catch {
    // Another script may have written this value.
  }
};
/** Find the visitor's location once in 20 days. */
export const findPlace = async (
  signal: AbortSignal,
  store: Store,
  geography: Rb2bOptions["geography"]
): Promise<Place> => {
  if (store.read("_reb2bgeo")) {
    return place(savedLocation(store) ?? {});
  }
  try {
    let found: Location | undefined;
    if (isCallable(geography)) {
      found = await geography();
    } else if (geography) {
      const key = encodeURIComponent(geography.ipApiKey);
      found = await load(
        signal,
        `https://pro.ip-api.com/json?key=${key}&fields=${locationFields}`
      );
    }
    if (found && !signal.aborted) {
      store.save("_reb2bgeo", encodeURIComponent(JSON.stringify(found)), {
        age: 20 * day,
      });
      return place(found);
    }
  } catch {
    // Without a location the visitor counts as outside the fence.
  }
  return place({});
};

type Partners = NonNullable<Rb2bOptions["identity"]>;
type Lookup = () => Promise<boolean>;
/** Ask the chosen partners. True if at least one of them knows the visitor in time. */
export const askPartners = async (
  signal: AbortSignal,
  store: Store,
  { alocdn, liveIntent, usBrowserSpeed }: Partners,
  proxy: boolean,
  opened: (client: LiveIntentClient) => void
) => {
  const save = (name: string, value: Fields[string], split: number) => {
    if (!isText(value) || !digest.test(value) || signal.aborted) {
      return false;
    }
    store.save(name, value, { age: month, split });
    return true;
  };
  const speed: Lookup = async () => {
    const reply = await load(signal, speedAddress, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    return save("_reb2bfxf", reply?.md5_lower_case, 7);
  };
  const target: Lookup = async () => {
    const reply = await load(signal, alocdnAddress, { credentials: "include" });
    return save("_reb2btd", reply?.md5_email, 9);
  };
  const resolve =
    (create: NonNullable<Partners["liveIntent"]>): Lookup =>
    async () => {
      const client = create({
        identityResolutionConfig: { publisherId },
        sync: false,
      });
      opened(client);
      const release = () => client.dispose();
      if (signal.aborted) {
        release();
        return false;
      }
      signal.addEventListener("abort", release, { once: true });
      const { md5, sha2 } = await client.resolve({
        qf: proxy ? "0.9" : "0.3",
        resolve: ["md5", "sha2"],
      });
      const saved = [save("_reb2bli", md5, 6), save("_reb2bsha", sha2, 18)];
      return saved.includes(true);
    };
  const lookups: Lookup[] = [];
  if (usBrowserSpeed && !proxy && !store.read("_reb2bfxf")) {
    lookups.push(speed);
  }
  if (alocdn && !store.read("_reb2btd")) {
    lookups.push(target);
  }
  if (liveIntent && !store.read("_reb2bli") && !store.read("_reb2bsha")) {
    lookups.push(resolve(liveIntent));
  }
  const answers = await Promise.all(
    lookups.map(async (lookup) => {
      const { promise, resolve: giveUp } = Promise.withResolvers<boolean>();
      const cancel = later(signal, timeout, () => giveUp(false));
      const stop = () => giveUp(false);
      signal.addEventListener("abort", stop, { once: true });
      try {
        return await Promise.race([lookup(), promise]);
      } catch {
        return false;
      } finally {
        cancel();
        signal.removeEventListener("abort", stop);
      }
    })
  );
  return answers.includes(true);
};
