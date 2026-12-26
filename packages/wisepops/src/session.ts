import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Provider } from "./providers.js";
import { cameFromOutside, originOf } from "./referrer.js";

const name = "wisepops_session";
const lifetime = 7_200_000;
export type CampaignId = number | string;
type Counts = Record<string, number>;

export const campaignTypes = ["popup", "bar", "embed", "sticky"] as const;
export type CampaignType = (typeof campaignTypes)[number];

const clickIds = [
  "gclid",
  "fbclid",
  "msclkid",
  "ttclid",
  "li_fat_id",
  "twclid",
  "gad_campaignid",
];
const tags = ["source", "medium", "campaign", "term", "content"];
const platforms = [
  ["gclid", "google"],
  ["gad_campaignid", "google"],
  ["fbclid", "meta"],
  ["msclkid", "microsoft"],
  ["ttclid", "tiktok"],
  ["li_fat_id", "linkedin"],
  ["twclid", "twitter"],
] as const;
const tabKeys = new Map<string, string>(
  Object.entries<string>({
    formSession: "i",
    step: "s",
    uniqueCoupon: "c",
    uniqueCouponText: "ct",
  })
);

const numbersIn = (value: Value): Counts =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter((entry): entry is [string, number] =>
      isNumber(entry[1])
    )
  );
const textsIn = (value: Value): Record<string, string> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter((entry): entry is [string, string] =>
      isText(entry[1])
    )
  );
const tabsIn = (value: Value): Record<string, Fields> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter((entry): entry is [string, Fields] =>
      isFields(entry[1])
    )
  );

export interface SessionData {
  bars: Counts;
  closed: CampaignId[];
  countdowns: Counts;
  debugToken: string | null;
  embeds: Counts;
  mtime: number | null;
  pageviews: number;
  popups: Counts;
  ref: string | null;
  sticky: Record<string, Fields>;
  testIp: string | null;
  utm: Record<string, string>;
}
const empty = (): SessionData => ({
  bars: {},
  closed: [],
  countdowns: {},
  debugToken: null,
  embeds: {},
  mtime: null,
  pageviews: 0,
  popups: {},
  ref: null,
  sticky: {},
  testIp: null,
  utm: {},
});
const restore = (saved: Fields): SessionData => ({
  bars: numbersIn(saved.bars),
  closed: listOf(saved.closed).filter((id) => isText(id) || isNumber(id)),
  countdowns: numbersIn(saved.countdowns),
  debugToken: textOf(saved.debugToken) ?? null,
  embeds: numbersIn(saved.embeds),
  mtime: numberOf(saved.mtime) ?? null,
  pageviews: numberOf(saved.pageviews) ?? 0,
  popups: numbersIn(saved.popups),
  ref: textOf(saved.ref) ?? null,
  sticky: tabsIn(saved.sticky),
  testIp: textOf(saved.testIp) ?? null,
  utm: textsIn(saved.utm),
});
const campaignTags = (query: string) => {
  const parameters = new URLSearchParams(query);
  // Only the presence of a click ID is kept, never the ID.
  return Object.fromEntries([
    ...tags.flatMap((tag) => {
      const value = parameters.get(`utm_${tag}`);
      return value ? [[tag, value]] : [];
    }),
    ...clickIds.flatMap((tag) => (parameters.get(tag) ? [[tag, "yes"]] : [])),
  ]);
};
const lists = { bar: "bars", embed: "embeds", popup: "popups" } as const;

/** The state of one visit. It ends after two hours without a change. */
export const createSession = (initial: Provider, logger: Logger) => {
  let provider = initial;
  const saved = parseFields(provider.get(name));
  const recent =
    saved && Date.now() - (numberOf(saved.mtime) || Date.now()) < lifetime;
  const data = recent ? restore(saved) : empty();
  const write = () => {
    data.mtime = Date.now();
    provider.set(name, JSON.stringify(data), true);
  };
  const save = () => {
    try {
      write();
    } catch (error) {
      if (data.ref && data.ref !== originOf(data.ref)) {
        logger.log(
          "warn",
          "The session is too big. The referrer lost its path"
        );
        data.ref = originOf(data.ref);
        save();
        return;
      }
      const kept = [data.popups, data.bars, data.countdowns];
      if (kept.every((counts) => !Object.keys(counts).length)) {
        throw error;
      }
      logger.log("warn", "The session is too big. Display counts were dropped");
      data.popups = {};
      data.bars = {};
      data.countdowns = {};
      save();
    }
  };
  const waiting = new Map<string, PromiseWithResolvers<Fields>>();
  const tab = (id: CampaignId) => data.sticky[id];
  const tabReady = (id: CampaignId) => {
    const current = tab(id);
    if (current) {
      return Promise.resolve(current);
    }
    const pending = waiting.get(String(id)) ?? Promise.withResolvers<Fields>();
    waiting.set(String(id), pending);
    return pending.promise;
  };
  const setTab = (id: CampaignId, key: string, value: Value) => {
    const current = tab(id);
    if (current) {
      current[tabKeys.get(key) ?? key] = value;
      save();
    }
    return current !== undefined;
  };
  const change = (update: Partial<SessionData>) => {
    Object.assign(data, update);
    save();
  };
  if (document.referrer && cameFromOutside()) {
    change({ ref: document.referrer });
  }
  Object.assign(data.utm, campaignTags(location.search));

  return {
    /** The advertising platform that sent the visitor. */
    adPlatform: () => platforms.find(([key]) => data.utm[key])?.[1],
    /** Count a page. An arrival from another site starts again at one. */
    countPage(followUp: boolean) {
      change({
        pageviews: cameFromOutside() && !followUp ? 1 : data.pageviews + 1,
      });
      for (const list of Object.values(lists)) {
        for (const id of Object.keys(data[list])) {
          data[list][id] = (data[list][id] ?? 0) + 1;
        }
      }
      save();
    },
    data: (): Readonly<SessionData> => data,
    disableTab(id: CampaignId) {
      Reflect.deleteProperty(data.sticky, id);
      waiting.delete(String(id));
      save();
      return true;
    },
    enableTab(id: CampaignId) {
      const created: Fields = {};
      data.sticky[id] = created;
      save();
      waiting.get(String(id))?.resolve(created);
      waiting.delete(String(id));
      return true;
    },
    /** The original compares numbers, so an ID that was stored as text never matches. */
    isClosed: (id: CampaignId) => data.closed.includes(Number(id)),
    save,
    setClosed(id: CampaignId) {
      change({ closed: [...new Set([...data.closed, id])] });
    },
    setDebugToken(debugToken: string | null) {
      change({ debugToken });
    },
    setDisplayed(id: CampaignId, type: CampaignType) {
      data[lists[type === "sticky" ? "popup" : type]][id] = 0;
      save();
    },
    setTab,
    /** Store a value as soon as the tab of a campaign exists. */
    async setTabLater(id: CampaignId, key: string, value: Value) {
      await tabReady(id);
      return setTab(id, key, value);
    },
    setTestIp(testIp: string) {
      change({ testIp });
    },
    startTimer(id: CampaignId) {
      const started = data.countdowns[id];
      if (started) {
        return new Date(started);
      }
      const now = Date.now();
      data.countdowns[id] = now;
      save();
      return new Date(now);
    },
    tab,
    tabValue: (id: CampaignId, key: string) =>
      tab(id)?.[tabKeys.get(key) ?? key] ?? null,
    timer(id: CampaignId) {
      const started = data.countdowns[id];
      return started ? new Date(started) : undefined;
    },
    use(next: Provider) {
      provider.remove(name);
      provider = next;
      save();
    },
  };
};
export type Session = ReturnType<typeof createSession>;
