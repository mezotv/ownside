import { decorations } from "./click-bits.js";
import { listClick } from "./click-lists.js";
import { writeStoredClick } from "./click-storage.js";
import { saveCookie } from "./cookies.js";
import type { CookieSettings } from "./cookies.js";
import { cookieHash } from "./encoding.js";
import { obfuscatedClick } from "./obfuscated-click.js";
import { pageKey } from "./page-key.js";

const quarter = 7_776_000;
const plainId = /^[\w-]+$/u;
const plainPrefix = /^\w+$/u;

export interface Arrival {
  campaign?: string;
  dclid?: string;
  gbraid?: string;
  gclid?: string;
  gclsrc?: string;
  source?: string;
  /** How the source of the click reached this page. */
  sourceDecoration?: number;
  wbraid?: string;
}

const parse = (query: string): Arrival => {
  const params = new URLSearchParams(query);
  const read = (name: string) => {
    const value = params.get(name) ?? "";
    return plainId.test(value) ? value : undefined;
  };
  const arrival: Arrival = {};
  const members = [
    ["dclid", read("dclid")],
    ["gbraid", read("gbraid")],
    ["gclid", read("gclid")],
    ["gclsrc", params.get("gclsrc") ?? undefined],
    ["source", read("gad_source")],
    ["wbraid", read("wbraid")],
    ["campaign", params.get("gad_campaignid") ?? undefined],
  ] as const;
  for (const [name, value] of members) {
    if (value !== undefined) {
      arrival[name] = value;
    }
  }
  return arrival;
};

const isEmpty = (arrival: Arrival) => Object.keys(arrival).length === 0;

/** The click IDs in the address of this page. */
export const readAddress = (): Arrival => {
  const fromFragment = parse(location.hash.slice(1));
  const fromQuery = parse(location.search);
  const arrival: Arrival = { ...fromFragment, ...fromQuery };
  if (arrival.source) {
    arrival.sourceDecoration =
      (fromQuery.source ? decorations.query : 0) +
      (fromFragment.source ? decorations.fragment : 0);
  }
  return arrival;
};

const readReferrer = (): Arrival => {
  if (!URL.canParse(document.referrer)) {
    return {};
  }
  const { source: _source, ...previous } = parse(
    new URL(document.referrer).search
  );
  return previous;
};

/** The click that led to this page, from its address or else from the referrer. */
export const readArrival = (): Arrival => {
  const arrival = readAddress();
  return isEmpty(arrival) ? readReferrer() : arrival;
};

export const searchClick = ({ gclid, gclsrc }: Arrival) =>
  gclsrc === undefined || gclsrc === "aw" || gclsrc === "aw.ds"
    ? gclid
    : undefined;
export const displayClick = ({ dclid, gclid, gclsrc }: Arrival) =>
  gclid && ["3p.ds", "aw.ds", "ds"].includes(gclsrc ?? "") ? gclid : dclid;

/** Clicks on advertisements for hotels and flights have cookies of their own. */
const otherKinds = new Map([
  ["gf", "gf"],
  ["ha", "ha"],
]);

/** Find a click ID and how it reached this page. */
const locate = (choose: (arrival: Arrival) => string | undefined) => {
  const own = choose(readAddress());
  if (own) {
    const values = [...new URLSearchParams(location.search).values()];
    return {
      decoration: values.includes(own)
        ? decorations.query
        : decorations.fragment,
      id: own,
    };
  }
  const previous = choose(readReferrer());
  return previous && { decoration: decorations.referrer, id: previous };
};

export const prefixOf = ({ prefix }: CookieSettings) =>
  plainPrefix.test(prefix) ? prefix : "_gcl";
/** Click cookies last 90 days at most. */
export const limited = (settings: CookieSettings): CookieSettings => ({
  ...settings,
  expires: Math.min(settings.expires, quarter),
});

/** Remember how the visitor arrived, for conversions on later pages. */
export const saveArrival = (
  arrival: Arrival,
  settings: CookieSettings,
  now = Date.now()
) => {
  const cookie = limited(settings);
  const prefix = prefixOf(settings);
  const seconds = Math.round(now / 1000);
  const save = (kind: string, value: string) =>
    saveCookie(`${prefix}_${kind}`, value, cookie, now);
  const search = searchClick(arrival);
  const display = displayClick(arrival);
  const other = otherKinds.get(arrival.gclsrc ?? "");
  if (search) {
    save("aw", `GCL.${seconds}.${search}`);
  }
  if (display) {
    save("dc", `GCL.${seconds}.${display}`);
  }
  if (other && arrival.gclid) {
    save(other, `GCL.${seconds}.${arrival.gclid}`);
  } else if (!search && !display) {
    if (arrival.wbraid) {
      save("gb", `GCL.${seconds}.${arrival.wbraid}`);
    }
    if (arrival.gbraid) {
      save("ag", `2.1.k${arrival.gbraid}$i${seconds}`);
    }
  }
  if (arrival.source) {
    const page = cookieHash(pageKey());
    save("gs", `2.1.k${arrival.source}$i${seconds}$u${page}`);
  }
};

/** Remember in storage how the click IDs reached this page. */
export const storeArrival = (settings: CookieSettings, now = Date.now()) => {
  const expires = now + limited(settings).expires * 1000;
  const obfuscated = obfuscatedClick();
  const search = locate(searchClick);
  const display = locate(displayClick);
  if (obfuscated) {
    listClick(
      "gcl_aw",
      { decoration: decorations.obfuscated, id: obfuscated },
      expires,
      now
    );
  }
  if (search) {
    writeStoredClick(search, expires, now);
  }
  if (display) {
    listClick("gcl_dc", display, expires, now);
  }
};
