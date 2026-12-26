import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { checkCondition, prepare } from "./conditions.js";
import { deviceCodes } from "./detect.js";
import { lower, matches } from "./matchers.js";
import type { Runtime } from "./runtime.js";
import type { StorageKey } from "./storage.js";
import {
  withoutHash,
  withoutProtocol,
  withoutQuery,
  withoutSlash,
} from "./urls.js";

type Counts = Record<string, number | null>;
/** Something the visitor did that audience rules count. */
export interface AudienceItem {
  data?: Value;
  type: string;
}
interface AudienceRule {
  audience: number;
  groups: Fields[];
  hidden: boolean;
  session: boolean;
  sticky: boolean;
}
interface Memberships {
  audiences: string[];
  /** Uses of each rule that a cached answer still covers. Null means forever. */
  cache: Counts;
}
interface Lasting extends Memberships {
  history: Counts;
  today: Counts;
}
interface Visit extends Memberships {
  counts: Counts;
}

const members = (text = "") => text.split(".").filter(Boolean);
const readCounts = (text?: string): Counts =>
  Object.fromEntries(
    members(text).map((pair) => {
      const [id = "", value] = pair.split("@");
      return [id, value === "nu" ? null : Number(value) || 0];
    })
  );
const writeCounts = (counts: Counts) =>
  Object.entries(counts)
    .map(([id, value]) => `${id}@${value ?? "nu"}`)
    .join(".");
const countsOf = (value: Value): Counts =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([id, count]) => [
      id,
      count === null ? null : Number(count) || 0,
    ])
  );
const raise = (counts: Counts, id: string, by: number) => {
  counts[id] = (counts[id] ?? 0) + by;
};
const codes = new Map(
  Object.entries({
    0: "d",
    1: "ip",
    12: "c",
    13: "i6",
    14: "i7",
    15: "i8",
    16: "i9",
    17: "i10",
    18: "f",
    2: "tb",
    26: "ws",
    27: "ms",
    28: "ss",
    3: "an",
    33: "o",
    34: "s",
    35: "l",
    36: "ob",
    39: "i11",
    4: "w",
    42: "dt",
    44: "dk",
    5: "m",
    52: "e",
  })
);

type Match = (
  item: AudienceItem,
  condition: Fields,
  runtime: Runtime
) => boolean;
const byCode: Match = (_item, { parameter }, { state }) =>
  `.${deviceCodes(state)}`.includes(`.${codes.get(String(parameter))}.`);
const byAddress: Match = ({ data }, condition) => {
  const address = withoutHash(lower(data));
  return matches(
    condition.selectMethod,
    condition.includeUrlParams ? address : withoutQuery(address),
    condition.selectParameter
  );
};
const byPage =
  (type: string, details?: string): Match =>
  (_item, condition, runtime) =>
    details === undefined || condition.selectParameter2 === "any"
      ? checkCondition(
          "_PageType",
          {
            ...condition,
            selectMethod:
              condition.selectMethod === "count"
                ? "equals"
                : condition.selectMethod,
            selectParameter: type,
          },
          runtime
        )
      : checkCondition(details, condition, runtime);
const byPageCondition =
  (type: string): Match =>
  (_item, condition, runtime) =>
    checkCondition(type, condition, runtime);
const itemMatches = new Map<string, Match>(
  Object.entries({
    Audience: ({ data }, { parameter }) => matches("equals", data, parameter),
    Browser: byCode,
    CartViews: byPage("cart"),
    CategoryViews: byPage("category", "_CategoryPage"),
    City: byPageCondition("_City"),
    Country: byPageCondition("_Country"),
    DeviceType: byCode,
    EventProp({ data }, condition) {
      const { name, props } = fieldsOf(data);
      return (
        lower(name) === lower(condition.eventName) &&
        Object.entries(fieldsOf(props)).some(
          ([key, value]) =>
            key.toLowerCase() === condition.selectParameter &&
            matches(
              condition.selectMethod,
              isText(value) ? value.toLowerCase() : value,
              condition.selectParameter2
            )
        )
      );
    },
    HomepageViews: byPage("homepage"),
    IdentifiedUser: () => true,
    OSDeviceName: byCode,
    PageViews: () => true,
    PageVisited: byAddress,
    ProductFeaturesViews: byPageCondition("_ProductFeaturesViews"),
    ProductViews: byPage("product", "_ProductPage"),
    Referrer: ({ data, type }, condition, runtime) =>
      byAddress(
        { data: withoutSlash(lower(data)), type },
        {
          ...condition,
          selectParameter: withoutSlash(lower(condition.selectParameter)),
        },
        runtime
      ),
    Region: byPageCondition("_Region"),
    ScreenSize: byCode,
    SiteEvent: ({ data }, { selectParameter }) =>
      matches("equals", lower(data), selectParameter),
    TrafficSource: byPageCondition("_TrafficSource"),
    UnitClick: ({ data }, { parameter }) => matches("equals", data, parameter),
    UrlParam: byPageCondition("_URLParam"),
    UserAgent: (_item, { selectMethod, selectParameter }) =>
      matches(selectMethod, navigator.userAgent.toLowerCase(), selectParameter),
    VisitorType: byPageCondition("_VisitorType"),
  } satisfies Record<string, Match>)
);
const pageItems = [
  "CategoryViews",
  "HomepageViews",
  "ProductViews",
  "CartViews",
  "VisitorType",
  "ProductFeaturesViews",
];
const visitorItems = [
  "Browser",
  "ScreenSize",
  "OSDeviceName",
  "DeviceType",
  "UserAgent",
  "TrafficSource",
  "Country",
  "Region",
  "City",
];
/** Whether something that a visitor did or is fits a condition. */
export const isMatch = (
  item: AudienceItem,
  condition: Fields,
  runtime: Runtime
) => {
  const ready = prepare(condition);
  const { selectMethod } = ready;
  const positive = ["not_equals", "pair_not_equals"].includes(
    String(selectMethod)
  );
  try {
    return (
      itemMatches.get(item.type)?.(
        item,
        positive ? { ...ready, selectMethod: "equals" } : ready,
        runtime
      ) ?? false
    );
  } catch {
    return false;
  }
};

const readRules = (value: Value) =>
  listOf(value).flatMap((item): AudienceRule[] => {
    const { audience, hidden, rule, session, sticky } = fieldsOf(item);
    return audience === undefined || rule === undefined || session === undefined
      ? []
      : [
          {
            audience: Number(audience),
            groups: listOf(rule)
              .filter((group) => isFields(group))
              .map((group) => fieldsOf(group)),
            hidden: Boolean(hidden),
            session: Boolean(session),
            sticky: Boolean(sticky),
          },
        ];
  });

/** Count what the visitor does and work out which audiences that adds. */
export const createAudiences = (runtime: Runtime) => {
  const { state, storage } = runtime;
  let started = false;
  const parts = (key: StorageKey) => storage.read(key)?.split("*");
  const rules = () => readRules(state.audienceRules);

  const readLasting = (): Lasting | undefined => {
    const stored = parts("_dyaud_nchc");
    return (
      stored && {
        audiences: members(stored[0]),
        cache: readCounts(stored[3]),
        history: readCounts(stored[2]),
        today: readCounts(stored[1]),
      }
    );
  };
  const readVisit = (): Visit | undefined => {
    const stored = parts("_dyaud_sess");
    return (
      stored && {
        audiences: members(stored[0]),
        cache: readCounts(stored[2]),
        counts: readCounts(stored[1]),
      }
    );
  };
  const lasting = () =>
    readLasting() ?? { audiences: [], cache: {}, history: {}, today: {} };
  const visit = () => readVisit() ?? { audiences: [], cache: {}, counts: {} };
  const saveLasting = (change: Partial<Lasting>) => {
    const next = { ...lasting(), ...change };
    storage.write(
      "_dyaud_nchc",
      `${[...new Set(next.audiences)].join(".")}*${[next.today, next.history, next.cache].map(writeCounts).join("*")}`
    );
  };
  const saveVisit = (change: Partial<Visit>) => {
    const next = { ...visit(), ...change };
    storage.write(
      "_dyaud_sess",
      `${[...new Set(next.audiences)].join(".")}*${[next.counts, next.cache].map(writeCounts).join("*")}`
    );
  };
  const readPage = () => {
    const stored = parts("_dyaud_page");
    return stored && { day: stored[1] ?? "", updated: stored[2] ?? "" };
  };
  const savePage = (change: { day?: string; updated?: string }) => {
    const next = { day: "", updated: "", ...readPage(), ...change };
    storage.write("_dyaud_page", `*${next.day}*${next.updated}`);
  };
  /** The date in the time zone of the account. */
  const day = (offset = 0) =>
    new Date(
      runtime.now().getTime() +
        offset * 86_400_000 +
        (Number(state.tzo) || 0) * 3_600_000
    )
      .toISOString()
      .slice(0, 10);

  const groupPasses = (group: Fields, isVisit: boolean) => {
    const type = String(group.condType);
    if (type.startsWith("_")) {
      return false;
    }
    const known = lasting();
    const current = visit();
    return listOf(group.conds).some((item) => {
      const { condMatched, hitCount, hitCountMethod, id } = fieldsOf(item);
      if (type === "Metadata") {
        return Boolean(condMatched);
      }
      if (id === undefined || hitCount === undefined) {
        return false;
      }
      const key = String(id);
      const hits = isVisit
        ? (current.counts[key] ?? 0)
        : (known.history[key] ?? 0) + (known.today[key] ?? 0);
      return matches(hitCountMethod, hits, hitCount);
    });
  };

  const countItems = (items: AudienceItem[]) => {
    const known = lasting();
    const current = visit();
    const countRule = (
      rule: AudienceRule,
      group: Fields,
      item: AudienceItem
    ) => {
      const counts = rule.session ? current.counts : known.today;
      const cache = rule.session ? current.cache : known.cache;
      for (const entry of listOf(group.conds)) {
        const condition = fieldsOf(entry);
        if (condition.id !== undefined && isMatch(item, condition, runtime)) {
          raise(counts, String(condition.id), 1);
          if (!rule.hidden && (rule.session || cache[rule.audience] !== null)) {
            raise(cache, String(rule.audience), -1);
          }
        }
      }
    };
    for (const rule of rules()) {
      for (const group of rule.groups) {
        for (const item of items) {
          if (item.type === group.condType) {
            countRule(rule, group, item);
          }
        }
      }
    }
    saveLasting({ cache: known.cache, today: known.today });
    saveVisit({ cache: current.cache, counts: current.counts });
  };

  /** Work out memberships again until no audience depends on a new one. */
  const compute = () => {
    let changed = true;
    for (let pass = rules().length; pass > 0 && changed; pass -= 1) {
      const known = lasting();
      const current = visit();
      known.audiences = known.audiences.filter(
        (id) => known.cache[id] === null || (known.cache[id] ?? 0) > 0
      );
      current.audiences = current.audiences.filter(
        (id) => (current.cache[id] ?? 0) > 0
      );
      const added: AudienceItem[] = [];
      changed = false;
      for (const rule of rules()) {
        const group = rule.session ? current : known;
        const cached = group.cache[rule.audience];
        if (
          !rule.hidden &&
          (rule.session || cached !== null) &&
          (cached ?? 0) <= 0
        ) {
          const member = rule.groups.every((item) =>
            groupPasses(item, rule.session)
          );
          changed = true;
          if (member) {
            group.audiences.push(String(rule.audience));
            added.push({ data: rule.audience, type: "Audience" });
          }
          group.cache[rule.audience] =
            member && rule.sticky && !rule.session ? null : 1;
        }
      }
      if (changed) {
        saveLasting({ audiences: known.audiences, cache: known.cache });
        saveVisit({ audiences: current.audiences, cache: current.cache });
        countItems(added);
      }
    }
  };

  /** Take over the server's counts when they are newer than the stored ones. */
  const takeHistory = () => {
    const updated = readPage()?.updated ?? "";
    const { audCHC, audLDART } = state;
    if (
      audLDART !== undefined &&
      audCHC !== undefined &&
      (Number.isNaN(Date.parse(updated)) || String(audLDART) > updated)
    ) {
      saveLasting({ cache: {}, history: countsOf(audCHC) });
      savePage({ updated: String(audLDART) });
      if (rules().length) {
        countItems(
          members(String(state.aud ?? "")).map((id) => ({
            data: Number(id),
            type: "Audience",
          }))
        );
        compute();
      }
    }
  };
  const isStale = () => readPage()?.updated.slice(0, 10) !== day();
  const startDay = () => {
    const today = day();
    const previous = readPage()?.day ?? "";
    if (today <= previous) {
      return false;
    }
    const renewed = isStale();
    if (renewed) {
      takeHistory();
    }
    const { history, today: counted } = lasting();
    if (previous === day(-1)) {
      for (const [id, count] of Object.entries(counted)) {
        raise(history, id, count ?? 0);
      }
    }
    saveLasting({ history, today: {} });
    savePage({ day: today });
    return renewed;
  };
  const takeRecent = () => {
    const { audSCHC, audTAuds, audTCHC, audYAuds, audYCHC } = state;
    if (
      ![audSCHC, audTAuds, audTCHC, audYAuds, audYCHC].every(
        (item) => item instanceof Object
      )
    ) {
      return false;
    }
    saveVisit({ cache: {}, counts: countsOf(audSCHC) });
    const today = countsOf(audTCHC);
    const stale = isStale();
    if (stale) {
      for (const [id, count] of Object.entries(countsOf(audYCHC))) {
        raise(today, id, count ?? 0);
      }
    }
    const kept = Object.entries(lasting().cache)
      .filter(([, value]) => value === null)
      .map(([id]) => id);
    const audiences = [
      ...new Set([
        ...kept,
        ...listOf(audTAuds).map(String),
        ...(stale ? listOf(audYAuds).map(String) : []),
      ]),
    ];
    saveLasting({
      audiences,
      cache: Object.fromEntries(audiences.map((id) => [id, null])),
      today,
    });
    return true;
  };

  const start = () => {
    const first = !started;
    if (first) {
      storage.remove("_dyaud_nchc");
      storage.remove("_dyaud_page");
      storage.remove("_dyaud_sess");
    }
    const known = state.audienceRules !== undefined;
    let changed = false;
    if (!readVisit()) {
      changed = true;
      if (known) {
        saveVisit({ audiences: [], cache: {}, counts: {} });
      }
    }
    if (readPage() && readLasting()) {
      changed = startDay() || changed;
      if (first || changed) {
        takeHistory();
        changed = true;
      }
    } else {
      changed = true;
      if (known) {
        savePage({ day: day(), updated: String(state.audLDART || "0") });
        saveLasting({
          audiences: [],
          cache: {},
          history: countsOf(state.audCHC),
          today: {},
        });
      }
    }
    if (first || changed) {
      changed = takeRecent() || changed;
    }
    started = true;
    if (changed) {
      compute();
    }
  };

  const report = (...items: AudienceItem[]) => {
    if (rules().length) {
      start();
      countItems(items);
      compute();
    }
  };
  const own = () => {
    if (!rules().length) {
      return [];
    }
    start();
    return [...lasting().audiences, ...visit().audiences];
  };
  /** The visitor's audiences from the server and from this browser. */
  const all = (shared = false) => {
    const served =
      state.aud === undefined || state.aud === null ? "" : state.aud;
    return [
      ...own(),
      ...members(String(served)),
      ...(shared ? members(String(state.shrAud ?? "")) : []),
    ].filter((id, index, list) => list.lastIndexOf(id) === index);
  };

  return {
    all,
    /** Whether hits from audience counters satisfy a campaign condition. */
    countsPass(type: string, condition: Fields) {
      const { hitCount, hitCountMethod, id } = condition;
      if (hitCount === undefined || hitCountMethod === undefined) {
        return false;
      }
      const hits = visit().counts[String(id)] ?? 0;
      const referrer =
        type === "Referrer" &&
        isMatch(
          {
            data:
              String(state.referrer || document.referrer || "").split("/")[2] ??
              "",
            type,
          },
          condition,
          runtime
        );
      return matches(hitCountMethod, hits + Number(referrer), hitCount);
    },
    /** The event that a legacy tracking pixel stands for. */
    eventName(pixel: Value) {
      const names = rules()
        .flatMap(({ groups }) => groups)
        .filter(({ condType }) => condType === "SiteEvent")
        .flatMap(({ conds }) => listOf(conds).map((item) => fieldsOf(item)))
        .filter(({ parameter }) => String(parameter) === String(pixel))
        .map(({ selectParameter }) => String(selectParameter));
      return names.at(-1) ?? "";
    },
    /** Check each group of one audience's rule. */
    groupsPass(audience: Value) {
      const rule = rules().find(
        (item) => String(item.audience) === String(audience)
      );
      if (!rule) {
        throw new Error(`Audience ${String(audience)} is not defined`);
      }
      const { groups, session } = rule;
      return groups.length
        ? groups.map((group) => groupPasses(group, session))
        : [true];
    },
    includes(condition: Fields) {
      const found =
        members(String(state.aud ?? "")).includes(
          String(condition.parameter)
        ) ||
        lasting().audiences.includes(String(condition.parameter)) ||
        visit().audiences.includes(String(condition.parameter));
      return condition.hitCountMethod === ">="
        ? found
        : condition.hitCountMethod === "<" && !found;
    },
    /** The audiences that this browser worked out. */
    own,
    report,
    reportPage(referrer?: string, address?: string) {
      const items = visitorItems.map((type): AudienceItem => ({ type }));
      if (referrer !== undefined) {
        items.push({ data: referrer, type: "Referrer" });
      }
      if (address !== undefined) {
        const data = withoutProtocol(address);
        items.push(
          { data, type: "PageVisited" },
          { data, type: "UrlParam" },
          { type: "PageViews" }
        );
      }
      report(...items, ...pageItems.map((type) => ({ type })));
    },
    start,
    text: () => all().join("."),
  };
};
export type Audiences = ReturnType<typeof createAudiences>;
