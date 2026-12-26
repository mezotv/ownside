import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

type Place = "cookie" | "local" | "memory" | "session";
interface Entry {
  days?: number;
  /** Seconds. A cookie with a maximum age has no expiry date. */
  maxAge?: number;
  /** Whether a cookie belongs to this host only, not to the whole site. */
  ownHost?: boolean;
  places: Place[];
}
const longLived: Entry = { days: 365, places: ["cookie", "local"] };
const local: Entry = { places: ["local"] };
const entries = {
  __dy_preview_session: { places: ["cookie"] },
  _dyEventsSessionLog: { places: ["session"] },
  _dy_ai_app_source: { places: ["session"] },
  _dy_att_exps: local,
  _dy_cs_cookie_items: { days: 365, ownHost: true, places: ["cookie"] },
  _dy_cs_local_items: local,
  _dy_cs_session_items: { places: ["session"] },
  _dy_csc: { places: ["local", "memory"] },
  _dy_device: local,
  _dy_findify_enabled: { days: 365, places: ["cookie"] },
  _dy_preview_: { places: ["session"] },
  _dy_preview_mode: { places: ["session"] },
  _dy_soct: longLived,
  _dy_tealium_hash_data_and_ts: local,
  _dy_tsrc: local,
  _dyadnxs: local,
  _dyaud_nchc: { places: ["local", "memory"] },
  _dyaud_page: { places: ["local", "memory"] },
  _dyaud_sess: { places: ["session", "memory"] },
  _dybatch: local,
  _dycst: local,
  _dyexps: local,
  _dyid: { days: 30, places: ["cookie", "local"] },
  _dyid_server: { days: 30, places: ["cookie"] },
  _dyjsession: { maxAge: 1800, places: ["cookie"] },
  _dyprdobj: { places: ["cookie", "local"] },
  _dyrc: local,
  tealium_va: local,
} satisfies Record<string, Entry>;
export type StorageKey = keyof typeof entries;

const address = /^(?:\d+\.){3}\d+$/u;
const ownSuffix =
  /[-\w]+\.(?:[-\w]+\.xn--[-\w]+|[-\w]{2,}|[-\w]{2,3}\.[-\w]{2})$/iu;
const sharedSecondLevels = new Set(
  "ac co com net tp gov edu int ltd mil org pp msk".split(" ")
);
/** The domain that cookies are shared on. */
export const siteDomain = (host = location.hostname) => {
  if (host.split(".").length <= 2 || address.test(host)) {
    return host;
  }
  const domain = ownSuffix.exec(host)?.[0] ?? host;
  const labels = domain.split(".");
  const [, second = "", top = ""] = labels;
  return labels.length === 3 &&
    ["ca", "de", "ru"].includes(top) &&
    !sharedSecondLevels.has(second)
    ? `${second}.${top}`
    : domain;
};

const readPlaces = (key: string, places: Place[]) => {
  for (const place of places) {
    const value =
      place === "cookie"
        ? cookieEntries().find(([name]) => name === key)?.[1]
        : readStorage(
            place === "session" ? "sessionStorage" : "localStorage",
            key
          );
    if (value !== undefined && value !== null) {
      return place === "cookie" ? decodeURIComponent(value) : value;
    }
  }
  return null;
};
const cookieLimit = 3200;
const lifetime = ({ days, maxAge }: Entry) =>
  maxAge === undefined
    ? `expires=${new Date(Date.now() + (days ?? 30) * 86_400_000).toUTCString()}`
    : `max-age=${maxAge}`;
const writePlaces = (key: string, value: string | null, entry: Entry) => {
  for (const place of entry.places) {
    if (place === "cookie") {
      const encoded = encodeURIComponent(value ?? "");
      const age = value === null ? "max-age=0" : lifetime(entry);
      if (encoded.length <= cookieLimit) {
        writeCookie(
          key,
          encoded,
          `${age};path=/;domain=${entry.ownHost ? location.hostname : siteDomain()};secure;SameSite=Lax`
        );
      }
    } else if (place !== "memory") {
      writeStorage(
        place === "session" ? "sessionStorage" : "localStorage",
        key,
        value
      );
    }
  }
};

/** The lists of entries that an account's own code made with `StorageUtils`. */
const pageLists = [
  ["cookie", "_dy_cs_cookie_items"],
  ["local", "_dy_cs_local_items"],
  ["session", "_dy_cs_session_items"],
] as const;
const listedIn = (list: StorageKey) =>
  (readPlaces(list, entries[list].places) ?? "").split(":").filter(Boolean);
const pageEntries = () =>
  new Set(
    pageLists.flatMap(([, list]) =>
      listedIn(list).map((name) => decodeURIComponent(name))
    )
  );

const ownEntry = /^_{1,2}dy/u;
/** Delete everything that Dynamic Yield and the code of the account keep here. */
export const forgetVisitor = () => {
  const domains = new Set([siteDomain(), ...cookieDomains(location.hostname)]);
  const added = pageEntries();
  const isOwn = (name: string) => ownEntry.test(name) || added.has(name);
  for (const [name] of cookieEntries()) {
    if (isOwn(name)) {
      writeCookie(name, "", "max-age=0;path=/");
      for (const domain of domains) {
        writeCookie(name, "", `max-age=0;path=/;domain=${domain}`);
      }
    }
  }
  for (const area of ["localStorage", "sessionStorage"] as const) {
    try {
      for (const key of Object.keys(globalThis[area])) {
        if (isOwn(key)) {
          globalThis[area].removeItem(key);
        }
      }
    } catch {
      // Storage is unavailable, so there is nothing to delete.
    }
  }
};

/** The names that pages give to the places. */
export type PagePlace =
  | "cookieStorage"
  | "localStorage"
  | "memoryStorage"
  | "sessionStorage";
const placeOf = {
  cookieStorage: "cookie",
  localStorage: "local",
  memoryStorage: "memory",
  sessionStorage: "session",
} as const satisfies Record<PagePlace, Place>;
export interface PageEntryOptions {
  domain?: string;
  /** Days. */
  expire?: number;
  /** Seconds. */
  maxAge?: number;
  path?: string;
  sameSite?: string;
  secure?: boolean;
}
const writePageCookie = (
  name: string,
  value: string | null,
  {
    domain = location.hostname,
    expire = 30,
    maxAge,
    path = "/",
    sameSite = "Lax",
    secure = true,
  }: PageEntryOptions
) => {
  const encoded = encodeURIComponent(value ?? "");
  if (encoded.length <= cookieLimit) {
    writeCookie(
      name,
      encoded,
      [
        value === null ? "max-age=0" : lifetime({ days: expire, places: [] }),
        ...(maxAge && value !== null ? [`max-age=${maxAge}`] : []),
        `path=${path}`,
        `domain=${domain}`,
        ...(secure ? ["secure"] : []),
        `SameSite=${sameSite}`,
      ].join(";")
    );
  }
};

/** Browser storage that moves to memory while the visitor has not agreed. */
export const createStorage = (section: number, inMemory: () => boolean) => {
  const memory = new Map<string, string>();
  const viewKey = `_dyuss_${section}`;
  const all = new Map<string, Entry>([
    ...Object.entries(entries),
    [viewKey, { places: ["session"] }],
  ]);
  const read = (key: string) => {
    const entry = all.get(key);
    return entry && !inMemory()
      ? readPlaces(key, entry.places)
      : (memory.get(key) ?? null);
  };
  const write = (key: string, value: string | null) => {
    const entry = all.get(key);
    if (entry && !inMemory()) {
      writePlaces(key, value, entry);
    } else if (value === null) {
      memory.delete(key);
    } else {
      memory.set(key, value);
    }
  };
  const listPageEntry = (place: Place, name: string, isKept: boolean) => {
    const list = pageLists.find(([kind]) => kind === place)?.[1];
    if (list) {
      const names = new Set(listedIn(list));
      const key = encodeURIComponent(name);
      if (names.has(key) !== isKept) {
        if (isKept) {
          names.add(key);
        } else {
          names.delete(key);
        }
        write(list, [...names].join(":"));
      }
    }
  };
  const writePageEntry = (
    name: string,
    value: string | null,
    places: PagePlace[],
    options: PageEntryOptions
  ) => {
    if (inMemory() || places.includes("memoryStorage")) {
      if (value === null) {
        memory.delete(name);
      } else {
        memory.set(name, value);
      }
    }
    if (inMemory()) {
      return;
    }
    for (const area of places) {
      const place = placeOf[area];
      if (place === "cookie") {
        writePageCookie(name, value, options);
      } else {
        writePlaces(name, value, { places: [place] });
      }
      listPageEntry(place, name, value !== null);
    }
  };
  return {
    addPageView: () => write(viewKey, String(Number(read(viewKey)) + 1)),
    /** Move everything that is stored in the browser to memory. */
    clearFootprint() {
      for (const name of pageEntries()) {
        const value = readPlaces(name, ["cookie", "local", "session"]);
        if (value !== null) {
          memory.set(name, value);
          writePlaces(name, null, { places: ["cookie", "local", "session"] });
          writePlaces(name, null, { ownHost: true, places: ["cookie"] });
        }
      }
      for (const [key, entry] of all) {
        const value = readPlaces(key, entry.places);
        if (value !== null) {
          memory.set(key, value);
          writePlaces(key, null, entry);
        }
      }
    },
    /** Entries that the code of the account makes. A withdrawal deletes them. */
    page: {
      read(name: string, places: PagePlace[]) {
        if (inMemory()) {
          return memory.get(name) ?? null;
        }
        for (const area of places) {
          const value =
            area === "memoryStorage"
              ? memory.get(name)
              : readPlaces(name, [placeOf[area]]);
          if (value !== undefined && value !== null) {
            return value;
          }
        }
        return null;
      },
      write: writePageEntry,
    },
    /** How many page views of this session reported units, as text. */
    pageViews: () => read(viewKey),
    read: (key: StorageKey) => read(key),
    /** Read what the browser keeps, whatever the visitor agreed to. */
    readKept: (key: StorageKey) => readPlaces(key, entries[key].places),
    remove: (key: StorageKey) => write(key, null),
    restoreFootprint() {
      for (const [key, value] of memory) {
        const entry = all.get(key);
        if (entry) {
          writePlaces(key, value, entry);
          memory.delete(key);
        }
      }
    },
    write: (key: StorageKey, value: string) => write(key, value),
  };
};
export type SiteStorage = ReturnType<typeof createStorage>;
