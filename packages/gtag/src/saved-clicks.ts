import {
  countAnalyticsBraids,
  newestAnalyticsClick,
  analyticsClicks,
} from "./analytics-clicks.js";
import { saveBrowser, savedBrowser } from "./browser-cookie.js";
import { decorations, joinBits, places } from "./click-bits.js";
import { listedClicks } from "./click-lists.js";
import type { ListName } from "./click-lists.js";
import { readStoredClick } from "./click-storage.js";
import { limited, prefixOf, searchClick } from "./clicks.js";
import { cookieValues, saveCookie } from "./cookies.js";
import type { CookieSettings } from "./cookies.js";

const plainId = /^[\w-]+$/u;
const lifetime = 7_776_000;
/** The query and fragment, for clicks from the history of the tab. */
const addressBits = decorations.query + decorations.fragment;

export interface SavedClick {
  id: string;
  /** Whether a server container asks to use this click. */
  isMarked?: boolean;
  /** Conversion actions that this click has already been counted for. */
  labels: string[];
  /** The page that the visitor landed on, as a hash. */
  page?: string | undefined;
  /** Seconds since the epoch. */
  time: number;
}

/** Older cookies hold a list: GCL.<seconds>.<id>[.<label>]. */
const parseList = (value: string): SavedClick | undefined => {
  const [version, time, id, ...labels] = value.split(".");
  return version && id && plainId.test(id)
    ? { id, labels, time: Number(time) || 0 }
    : undefined;
};

/** Newer cookies hold one letter per field: 2.1.k<id>$i<seconds>. */
const parseLetters = (value: string): SavedClick | undefined => {
  const body = /^2\.1\.(?<body>.+)$/u.exec(value)?.groups?.body ?? "";
  const parts = body.split("$").map((part) => [part.charAt(0), part.slice(1)]);
  const read = (letter: string) => parts.find(([name]) => name === letter)?.[1];
  const id = read("k");
  return id
    ? {
        id,
        labels: parts.flatMap(([name, text]) =>
          name === "b" ? (text ?? "") : []
        ),
        page: read("u"),
        time: Number(read("i")) || 0,
        ...(read("m") === "1" && { isMarked: true }),
      }
    : undefined;
};

const kinds = ["aw", "dc", "gb", "ag", "gs"] as const;
export type ClickKind = (typeof kinds)[number];
const parserOf = (kind: ClickKind) =>
  kind === "ag" || kind === "gs" ? parseLetters : parseList;

const savedClicks = (kind: ClickKind, prefix: string): SavedClick[] => {
  const parse = parserOf(kind);
  return cookieValues(`${prefix}_${kind}`)
    .flatMap((value) => parse(value) ?? [])
    .toSorted((left, right) => right.time - left.time);
};
/** The newest click of one kind. */
export const savedClick = (
  kind: ClickKind,
  prefix: string
): SavedClick | undefined => savedClicks(kind, prefix)[0];

const braidKinds = ["gb", "ag"] as const;
/** Whether the newest click identifies a campaign and not a visitor. */
export const prefersBraids = (prefix: string) => {
  const direct = Math.max(
    savedClick("aw", prefix)?.time ?? 0,
    newestAnalyticsClick("click")
  );
  const braids = braidKinds.map((kind) => savedClick(kind, prefix)?.time ?? 0);
  return Math.max(newestAnalyticsClick("braid"), ...braids) > direct;
};
/** Clicks that identify a campaign, when they are the newest. */
export const savedBraids = (prefix: string) =>
  prefersBraids(prefix)
    ? braidKinds.flatMap((kind) => {
        const click = savedClick(kind, prefix);
        return click ? [{ click, kind }] : [];
      })
    : [];

/** Write a click. Its cookie lasts for a time that starts with the click itself. */
const saveClick = (
  kind: ClickKind,
  { id, labels, time }: SavedClick,
  settings: CookieSettings
) =>
  saveCookie(
    `${prefixOf(settings)}_${kind}`,
    parserOf(kind) === parseList
      ? ["GCL", time, id, ...labels].join(".")
      : `2.1.k${id}$i${time}${labels.map((name) => `$b${name}`).join("")}`,
    limited(settings),
    time * 1000
  );

/** Give the newest click of each kind the lifetime that the settings ask for. */
export const refreshClicks = (settings: CookieSettings) => {
  for (const kind of ["aw", "dc", "gb", "ag"] as const) {
    const click = savedClick(kind, prefixOf(settings));
    if (click) {
      saveClick(kind, click, settings);
    }
  }
};

/** Mark a conversion action as counted. Returns one digit per click, 1 for a repeat. */
export const countBraids = (label: string, settings: CookieSettings) => {
  const prefix = prefixOf(settings);
  const repeats = savedBraids(prefix).map(({ click, kind }) => {
    if (click.labels.includes(label)) {
      return "1";
    }
    saveClick(kind, { ...click, labels: [...click.labels, label] }, settings);
    return "0";
  });
  return repeats.includes("1") ? repeats.join(".") : undefined;
};

interface Navigation {
  entries: () => { url: string | null }[];
}
/** The latest click in the history of this tab. */
const visitedClick = (host: Window & { navigation?: Navigation } = window) => {
  const addresses = host.navigation?.entries().map(({ url }) => url) ?? [];
  for (const url of [...addresses, location.href].toReversed()) {
    const query = new URLSearchParams(
      url && URL.canParse(url) ? new URL(url).search : ""
    );
    const gclid = query.get("gclid");
    if (gclid) {
      const gclsrc = query.get("gclsrc");
      const id = searchClick({ gclid, ...(gclsrc !== null && { gclsrc }) });
      return id && plainId.test(id) ? id : undefined;
    }
  }
};

export interface FoundClick {
  decoration: number;
  id: string;
  place: number;
  /** Seconds since the epoch. */
  time: number;
}

/** Collect clicks. A click that was found before counts once. */
const clickCollection = () => {
  const found = new Map<string, FoundClick>();
  return {
    add(click: FoundClick) {
      const known = found.get(click.id);
      found.set(
        click.id,
        known
          ? {
              decoration: joinBits(known.decoration, click.decoration),
              id: click.id,
              place: joinBits(known.place, click.place),
              time: Math.max(known.time, click.time),
            }
          : click
      );
    },
    list: () =>
      [...found.values()].toSorted((left, right) => right.time - left.time),
  };
};
const fromCookie = ({ id, time }: SavedClick): FoundClick => ({
  decoration: 0,
  id,
  place: places.cookie,
  time,
});
const fromLists = (name: ListName) =>
  listedClicks(name).map(({ decoration, id, time }) => ({
    decoration,
    id,
    place: places.storage,
    time: time / 1000,
  }));

/** Clicks that a server container has put in a cookie. */
const serverClicks = () =>
  cookieValues("FPGCLAW").flatMap((value) => {
    const click = parseLetters(value);
    return click?.isMarked
      ? [{ ...fromCookie(click), place: places.server, time: click.time }]
      : [];
  });

const summarize = (clicks: readonly FoundClick[]) =>
  clicks.length > 0
    ? {
        ids: clicks.map(({ id }) => id).join("."),
        sources: clicks
          .map(({ decoration, place }) => `${decoration}_${place}`)
          .join("."),
      }
    : undefined;

/** All clicks on search advertisements, with how and where the tag found them. */
export const describeClicks = (
  prefix: string,
  {
    history,
    received,
    saved,
  }: {
    history: boolean;
    /** A click from the page that opened this one, before the visitor's choice. */
    received?: string | undefined;
    saved: boolean;
  }
) => {
  const clicks = clickCollection();
  const later = clickCollection();
  if (saved) {
    for (const click of savedClicks("aw", prefix)) {
      clicks.add(fromCookie(click));
    }
    const stored = readStoredClick();
    if (stored) {
      clicks.add({
        ...stored,
        place: places.storage,
        time: stored.time / 1000,
      });
    }
    for (const click of fromLists("gcl_aw")) {
      clicks.add(click);
    }
  }
  const found = clicks.list();
  for (const click of [...found, ...(saved ? serverClicks() : [])]) {
    later.add({ ...click, time: 0 });
  }
  const visited = history ? visitedClick() : undefined;
  if (visited) {
    later.add({
      decoration: addressBits,
      id: visited,
      place: places.navigation,
      time: 0,
    });
  }
  if (received) {
    later.add({
      decoration: decorations.opener,
      id: received,
      place: places.opener,
      time: 0,
    });
  }
  return summarize(later.list());
};

const isSaved = ({ place }: FoundClick) => place % 2 === places.cookie;
/** Clicks on display advertisements. Cookies come before other storage. */
export const describeDisplayClicks = (prefix: string) => {
  const clicks = clickCollection();
  for (const click of savedClicks("dc", prefix)) {
    clicks.add(fromCookie(click));
  }
  for (const click of fromLists("gcl_dc")) {
    clicks.add(click);
  }
  const found = clicks.list();
  return summarize([
    ...found.filter(isSaved),
    ...found.filter((click) => !isSaved(click)),
  ]);
};

/** Clicks that older versions of Google Analytics have saved. */
export const olderClicks = (prefix: string) => {
  if (prefix !== "_gcl") {
    return {};
  }
  return prefersBraids(prefix)
    ? { gacgb: analyticsClicks("braid") }
    : { gac: analyticsClicks("click") };
};
/** The same for a conversion, which marks campaigns as counted. */
export const countOlderClicks = (label: string, settings: CookieSettings) => {
  const clicks = olderClicks(prefixOf(settings));
  return {
    ...clicks,
    gacmcov: clicks.gacgb && countAnalyticsBraids(label, settings),
  };
};

/** What a decorated link passes to another domain of the site. */
export const linkedClicks = (prefix: string) => {
  const values: Record<string, string | undefined> = {};
  for (const kind of ["aw", "dc", "gb", "ag"] as const) {
    const [value] = cookieValues(`${prefix}_${kind}`);
    values[`_gcl_${kind}`] = value;
  }
  values[`${prefix}_au`] = savedBrowser(prefix);
  return values;
};

/** Store the clicks that a decorated link brought, unless this site knows newer ones. */
export const acceptClicks = (
  values: Record<string, string>,
  settings: CookieSettings
) => {
  const prefix = prefixOf(settings);
  const now = Math.round(Date.now() / 1000);
  for (const kind of ["aw", "dc", "gb", "ag"] as const) {
    const value = values[`_gcl_${kind}`] ?? "";
    const click = parserOf(kind)(value);
    const time = Math.min(click?.time ?? 0, now);
    if (
      click &&
      time + lifetime > now &&
      time > (savedClick(kind, prefix)?.time ?? 0)
    ) {
      saveCookie(`${prefix}_${kind}`, value, limited(settings), time * 1000);
    }
  }
  const browser = values[`${prefix}_au`] ?? "";
  if (/^\d+\.\d+$/u.test(browser)) {
    saveBrowser(browser, settings);
  }
};
