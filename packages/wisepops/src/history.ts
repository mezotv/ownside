import {
  fieldsOf,
  isFields,
  numberOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { klaviyoId } from "./klaviyo.js";
import type { Logger } from "./logger.js";
import { cookieValue } from "./providers.js";
import type { Provider } from "./providers.js";
import type { CampaignId } from "./session.js";
import { hostOf } from "./site.js";

export const historyName = "wisepops";
const version = 5;

/** What a visitor did with one campaign. */
export interface Seen {
  /** Time of the conversion. */
  c?: number;
  /** Set after the visitor closed the campaign. */
  cl?: number;
  /** Time of the last display. */
  d: number;
  /** Number of displays. */
  dc: number;
}
export interface HistoryData {
  cg?: number;
  cid: string;
  popups: Record<string, Seen>;
  sub: number;
  ucrn: number | null;
  v: number;
}
const optional = (key: string, value: Value) => {
  const number = numberOf(value);
  return number === undefined ? [] : [[key, number]];
};
const seenIn = (value: Fields): Seen => ({
  d: numberOf(value.d) ?? 0,
  dc: numberOf(value.dc) ?? 0,
  ...Object.fromEntries([
    ...optional("c", value.c),
    ...optional("cl", value.cl),
  ]),
});
const popupsIn = (value: Value): Record<string, Seen> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).flatMap(([id, entry]) =>
      isFields(entry) ? [[id, seenIn(entry)]] : []
    )
  );
const knownSubscriber = () => {
  const query = new URLSearchParams(location.search);
  return (
    klaviyoId() !== undefined ||
    cookieValue("MCPopupSubscribed") === "yes" ||
    query.get("utm_medium") === "email" ||
    query.get("utm_source") === "email" ||
    Boolean(hostOf(window).ShopifyAnalytics?.meta?.page?.customerId)
  );
};
/** The entry with the latest time, or undefined. */
const latest = (entries: [string, number][]) =>
  entries.toSorted((left, right) => right[1] - left[1]).at(0);

/** What Wisepops remembers about a visitor between visits. */
export const createHistory = (
  initial: Provider,
  logger: Logger,
  accountId: string
) => {
  let provider = initial;
  const raw = provider.get(historyName);
  const saved = parseFields(raw);
  if (raw && !saved) {
    logger.log("error", "The saved state could not be read");
  }
  const previous = saved?.cid;
  if (previous && previous !== accountId) {
    logger.log("error", `Conflict between accounts: ${String(previous)}`);
  }
  const data: HistoryData = {
    cid: accountId,
    popups: popupsIn(saved?.popups),
    sub: numberOf(saved?.sub) ?? 0,
    ucrn: saved
      ? (numberOf(saved.ucrn) ?? null)
      : Math.floor(Math.random() * 100),
    v: saved ? (numberOf(saved.v) ?? 0) : version,
  };
  const consent = numberOf(saved?.cg);
  if (consent !== undefined) {
    data.cg = consent;
  }
  if (knownSubscriber()) {
    data.sub = 1;
  }
  const save = () => {
    try {
      provider.set(historyName, JSON.stringify(data), false);
    } catch (error) {
      const [oldest] = Object.entries(data.popups).toSorted(
        (left, right) => left[1].d - right[1].d
      );
      if (!oldest) {
        throw error;
      }
      logger.log("warn", `Campaign ${oldest[0]} was dropped from the state`);
      Reflect.deleteProperty(data.popups, oldest[0]);
      save();
    }
  };
  const popup = (id: CampaignId) => data.popups[id];
  save();

  return {
    data: (): Readonly<HistoryData> => data,
    /** Whether consent was granted in this or an earlier visit. */
    granted: () => data.cg === 1,
    isClosed: (id: CampaignId) => Boolean(popup(id)?.cl),
    isConverted: (id: CampaignId) => Boolean(popup(id)?.c),
    lastConverted: () =>
      latest(
        Object.entries(data.popups).flatMap(([id, entry]) =>
          entry.c ? [[id, entry.c]] : []
        )
      ),
    lastDisplayed: () =>
      latest(Object.entries(data.popups).map(([id, entry]) => [id, entry.d])),
    /** Whole minutes since the last display. */
    minutesSince(id: CampaignId) {
      const entry = popup(id);
      return entry ? Math.floor(Math.abs(entry.d - Date.now()) / 60_000) : 0;
    },
    popup,
    save,
    setClosed(id: CampaignId) {
      data.popups[id] = {
        ...(popup(id) ?? { d: Date.now(), dc: 1 }),
        cl: 1,
      };
      save();
    },
    setConsent(granted: boolean) {
      data.cg = Number(granted);
      save();
    },
    setConverted(id: CampaignId) {
      const entry = popup(id);
      if (entry) {
        entry.c = Date.now();
        save();
      }
      return entry !== undefined;
    },
    setDisplayed(id: CampaignId) {
      const entry = popup(id);
      data.popups[id] = { ...entry, d: Date.now(), dc: (entry?.dc ?? 0) + 1 };
      save();
    },
    /** Remember a subscription. With an ID, only for a campaign that was shown. */
    setSubscribed(id?: CampaignId) {
      if (id !== undefined && !popup(id)) {
        return false;
      }
      data.sub = 1;
      save();
      return true;
    },
    use(next: Provider) {
      provider.remove(historyName);
      provider = next;
      save();
    },
  };
};
export type VisitorHistory = ReturnType<typeof createHistory>;
