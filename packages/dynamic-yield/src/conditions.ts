import { readCookie } from "@ownside/core/cookies";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  isChrome,
  isFirefox,
  isOpera,
  isSafari,
  isUnknownBrowser,
} from "./detect.js";
import { random } from "./hashes.js";
import {
  listMatches,
  lower,
  matches,
  number,
  pathMatches,
  productMatches,
} from "./matchers.js";
import { periodOf, productInterest } from "./product-interest.js";
import type { Runtime } from "./runtime.js";
import type { Condition } from "./site.js";
import {
  queryValue,
  withoutHash,
  withoutProtocol,
  withoutQuery,
  withoutSlash,
} from "./urls.js";

/** A condition with its texts in lower case, as every comparison expects. */
export const prepare = (condition: Fields): Fields => ({
  ...condition,
  includeUrlParams:
    condition.includeUrlParams === undefined || condition.includeUrlParams,
  selectParameter: isText(condition.selectParameter)
    ? condition.selectParameter.toLowerCase()
    : condition.selectParameter,
  selectParameter2: isText(condition.selectParameter2)
    ? condition.selectParameter2.toLowerCase()
    : condition.selectParameter2,
});

type Check = (
  condition: Fields,
  runtime: Runtime,
  campaign?: number
) => boolean;
const isMissingMatch = (method: Value) =>
  method === "not_equals" || method === "not_contains";
const compare = (condition: Fields, given: Value) =>
  matches(condition.selectMethod, given, condition.selectParameter);

const byLocation =
  (name: string): Check =>
  (condition, { state }) =>
    state[name] && condition.selectParameter !== null
      ? matches(
          condition.selectMethod,
          lower(state[name]),
          lower(condition.selectParameter)
        )
      : condition.selectMethod === "not_equals";
const fromServer: Check = ({ id }, { state }) =>
  Boolean(fieldsOf(state.satisfiedAudienceConditions)[String(id)]);
const byHits = (method: Value, found: boolean) => {
  if (method === ">=") {
    return found;
  }
  return method === "<" && !found;
};
const typeOf = ({ context }: Runtime) => lower(context()?.type);

/** Compare an address with one that a rule names, with or without its query. */
const byAddress = (condition: Fields, address: string, clean: Value) => {
  const { includeUrlParams, selectMethod } = condition;
  if (includeUrlParams || selectMethod === "regexp") {
    return matches(
      selectMethod,
      includeUrlParams ? address : withoutQuery(address),
      clean
    );
  }
  return matches(
    selectMethod,
    withoutQuery(address),
    withoutQuery(withoutProtocol(lower(clean)))
  );
};

const agentHas = (pattern: RegExp) =>
  pattern.test(navigator.userAgent.toLowerCase());
const isSystem = (pattern: RegExp) =>
  agentHas(pattern) || pattern.test(navigator.platform.toLowerCase());
const phone =
  /iphone|ipod|blackberry|android|htc|lg|midp|mmp|mobile|nokia|opera mini|palm|pocket|psp|sgh|smartphone|sonyericsson|symbian|treo mini|silk|ipad|kindle/u;
const systems = new Map([
  [0, () => agentHas(phone)],
  [1, () => agentHas(/iphone|ipod/u)],
  [
    2,
    () =>
      agentHas(/silk|ipad|android|kindle/u) &&
      (!agentHas(/android/u) || screen.width > 1024),
  ],
  [3, () => agentHas(/android/u) && screen.width <= 1024],
  [4, () => isSystem(/win/u)],
  [5, () => isSystem(/mac/u) && !agentHas(/iphone|ipod|ipad/u)],
  [35, () => isSystem(/linux/u)],
]);
const isExplorer = (version: number) => () => {
  const agent = navigator.userAgent.toLowerCase();
  const found = /msie (?<version>\d+)|trident.*rv;(?<newer>\d+)/u.exec(agent);
  return Number(found?.groups?.version ?? found?.groups?.newer) === version;
};
const browsers = new Map([
  [12, isChrome],
  [13, isExplorer(6)],
  [14, isExplorer(7)],
  [15, isExplorer(8)],
  [16, isExplorer(9)],
  [17, isExplorer(10)],
  [18, isFirefox],
  [33, isOpera],
  [34, isSafari],
  [36, isUnknownBrowser],
  [39, isExplorer(11)],
]);
const windows = new Map([
  [26, () => window.innerWidth > 1366],
  [27, () => window.innerWidth <= 1366 && window.innerWidth > 1024],
  [28, () => window.innerWidth < 1024],
]);
/** Rules on devices either ask for a value or for any other value. */
const isOrIsNot = (condition: Fields, test?: () => boolean) =>
  test !== undefined && test() === (condition.selectMethod === "equals");

const weatherDays = (condition: Fields, state: Fields) => {
  if (condition.weatherCondDaysMethod === "now") {
    return state.currentWeather ? [state.currentWeather] : [];
  }
  const day = /\d+/u.exec(String(condition.weatherCondDaysMethod));
  const days = listOf(state.weather);
  const last = Number(day?.[0]);
  return last < days.length ? days.slice(0, last + 1) : [];
};
const weatherLimit = (day: Fields, name: string, above: boolean) =>
  name === "temperature"
    ? fieldsOf(day.temp)[above ? "max" : "min"]
    : day[name];
const byWeather: Check = (condition, { state }) => {
  const { selectMethod, selectParameter, weatherMethod, weatherParameter } =
    condition;
  if (!(selectParameter && selectMethod && weatherMethod && weatherParameter)) {
    return false;
  }
  const name = lower(selectParameter);
  const days = weatherDays(condition, state).map((day) => fieldsOf(day));
  if (name === "weatherconditions") {
    return days.some((day) =>
      selectMethod === "equals"
        ? day.condition === weatherParameter
        : selectMethod === "not_equals" && day.condition !== weatherParameter
    );
  }
  const above = lower(selectMethod) === "above";
  if (
    !["temperature", "windspeed", "humidity"].includes(name) ||
    !(above || lower(selectMethod) === "below")
  ) {
    return false;
  }
  return days.some((day) => {
    const given = weatherLimit(day, name, above);
    return (
      given !== undefined &&
      matches(above ? ">" : "<", given, number(weatherParameter))
    );
  });
};

const minutesOf = (date: Date, utc: boolean) =>
  utc
    ? date.getUTCHours() * 60 + date.getUTCMinutes()
    : date.getHours() * 60 + date.getMinutes();
const byTimeOfDay: Check = (condition, { now }) => {
  const utc = condition.parameter === 0;
  const visitorZone = condition.parameter === 1;
  const read = (seconds: Value) => {
    const shift = visitorZone ? 60 * new Date(0).getTimezoneOffset() : 0;
    return minutesOf(new Date((number(seconds) + shift) * 1000), utc);
  };
  const current = minutesOf(now(), utc);
  const start = read(condition.selectParameter);
  const end = read(condition.selectParameter2);
  return end < start
    ? current <= end || current >= start
    : current >= start && current <= end;
};
const byDate: Check = (condition, { now }) => {
  const shift =
    condition.parameter === 1 ? now().getTimezoneOffset() * 60_000 : 0;
  const current = now().getTime();
  const start = number(condition.selectParameter) * 1000 + shift;
  const end = number(condition.selectParameter2) * 1000 + shift;
  switch (condition.selectMethod) {
    case "after": {
      return current >= start;
    }
    case "before": {
      return current <= end;
    }
    case "between": {
      return current >= start && current <= end;
    }
    default: {
      return false;
    }
  }
};
const byWeekDay: Check = (
  { parameter, selectParameter, timeZoneOffset },
  { now }
) => {
  const date = now();
  if (String(selectParameter) !== "1") {
    date.setTime(
      date.getTime() +
        date.getTimezoneOffset() * 60_000 +
        Number(timeZoneOffset) * 3_600_000
    );
  }
  return date.getDay() === Number(parameter);
};

const byProductDetails: Check = (condition, runtime) => {
  const rule = parseFields(String(condition.selectParameter));
  const type = typeOf(runtime);
  if (
    !(rule && Array.isArray(rule.conditions)) ||
    !["post", "product"].includes(type)
  ) {
    return false;
  }
  if (!rule.conditions.length) {
    return true;
  }
  const lists = new Set(
    rule.conditions
      .map((item) => fieldsOf(item))
      .filter(({ multi }) => multi !== undefined)
      .map(({ field }) => String(field))
  );
  const details: Fields = {};
  for (const [name, value] of Object.entries(
    fieldsOf(runtime.state.feedProperties)
  )) {
    if (isText(value)) {
      details[name] = lists.has(name.toLowerCase())
        ? value.split("|")
        : [value];
    } else {
      details[name] = value;
    }
  }
  if (details.price) {
    details.price = number(details.price);
  }
  const sku = runtime.context()?.data?.[0];
  return productMatches(
    sku === undefined ? details : { ...details, sku: lower(sku) },
    rule
  );
};
const byInterest =
  (action: "purchase" | "view"): Check =>
  (condition, { state }) => {
    const { hitCount, hitCountMethod, selectMethod } = condition;
    if ([hitCount, hitCountMethod, selectMethod].includes(undefined)) {
      return false;
    }
    const period = periodOf(selectMethod, condition.selectParameter);
    return matches(
      hitCountMethod,
      productInterest(state, action, period, condition.selectParameter2),
      hitCount
    );
  };

/** The part of the visitors that sees no experiences at all is 5%. New visitors have no part yet. */
export const isInGlobalControl = (visitor: string) => {
  if (!visitor) {
    return;
  }
  try {
    const cycle = BigInt.asUintN(64, BigInt(visitor)) / 4_503_599_627_370_496n;
    return Number(cycle % 100n) <= 4;
  } catch {
    return false;
  }
};

const storedValue = (condition: Fields, value: string | null | undefined) =>
  value
    ? matches(
        condition.selectMethod,
        value.toLowerCase(),
        condition.selectParameter2
      )
    : ["not_equals", "not_exists"].includes(lower(condition.selectMethod));
const byQuery = (condition: Fields) => {
  if (
    !(
      condition.selectParameter &&
      condition.selectParameter2 &&
      condition.selectMethod
    )
  ) {
    return false;
  }
  const given = queryValue(String(condition.selectParameter));
  return given
    ? matches(
        condition.selectMethod,
        given.toLowerCase(),
        condition.selectParameter2
      )
    : ["not_equals", "Not_exists", "not_contains"].includes(
        String(condition.selectMethod)
      );
};

const checks = new Map<string, Check>(
  Object.entries({
    _ActiveConsent: ({ parameter }, { consent, enabled }) =>
      enabled("ACTIVE_CONSENT") && Boolean(parameter) !== consent.isOptedOut(),
    _Affinity_Provider: () => true,
    _Browser: ({ parameter }) =>
      browsers.get(Number(parameter))?.(navigator.userAgent.toLowerCase()) ??
      false,
    _CartPage(condition, runtime) {
      const data = runtime.context()?.data;
      if (typeOf(runtime) !== "cart") {
        return false;
      }
      return data?.[0] === undefined
        ? isMissingMatch(condition.selectMethod)
        : Boolean(condition.selectParameter) &&
            listMatches(
              condition.selectMethod,
              data,
              condition.selectParameter
            );
    },
    _CategoryPage(condition, runtime) {
      const data = runtime.context()?.data;
      if (typeOf(runtime) !== "category") {
        return false;
      }
      return Array.isArray(data)
        ? pathMatches(
            condition.selectMethod,
            data,
            lower(condition.selectParameter).split("|")
          )
        : isMissingMatch(condition.selectMethod);
    },
    _City: byLocation("geoCity"),
    _Continent: byLocation("geoCont"),
    _CookieParam: (condition) =>
      Boolean(condition.selectParameter && condition.selectParameter2) &&
      storedValue(condition, readCookie(String(condition.selectParameter))),
    _Country: byLocation("geoCode"),
    _CurrentPage(condition) {
      const address = withoutHash(withoutProtocol(location.href.toLowerCase()));
      const preview = condition.includeUrlParams
        ? /(?<start>[?&])dypreview=[^&]*(?<rest>&?)/u
        : undefined;
      const clean = preview
        ? address.replace(preview, (...match) => {
            const { rest, start } = fieldsOf(match.at(-1));
            return rest ? String(start) : "";
          })
        : address;
      return byAddress(condition, clean, condition.selectParameter);
    },
    _Date: byDate,
    _DeviceBrand: (condition, { state }) =>
      compare(condition, lower(fieldsOf(state.deviceInfo).brand)),
    _DeviceType: (condition, { state }) =>
      compare(condition, lower(fieldsOf(state.deviceInfo).type)),
    _FirstPageInSession(condition, runtime) {
      if (!(runtime.session.isNew || runtime.consent.isOptedOut())) {
        return fromServer(condition, runtime);
      }
      const wanted = withoutSlash(
        withoutProtocol(lower(condition.selectParameter))
      );
      return byAddress(
        condition,
        runtime.session.landing,
        condition.selectMethod === "regexp" ? condition.selectParameter : wanted
      );
    },
    _GeoBasedPredictiveSpend: fromServer,
    _GeoBasedSpendHistory: fromServer,
    _GlobalControlGroup(condition, { visitor }) {
      const isControl = isInGlobalControl(visitor());
      return (
        isControl !== undefined &&
        compare(condition, isControl ? "controlgroup" : "dyexperiences")
      );
    },
    _LocationBySpendData: fromServer,
    _Metadata: fromServer,
    _OSDeviceName: (condition) =>
      isOrIsNot(condition, systems.get(Number(condition.parameter))),
    _PageEvent: () => true,
    _PageTitle: (condition) => compare(condition, document.title.toLowerCase()),
    _PageType(condition, runtime) {
      const { selectMethod, selectParameter } = condition;
      const type = typeOf(runtime);
      if (!type) {
        return selectMethod === "not_equals";
      }
      if (!(isText(selectParameter) && selectParameter)) {
        return false;
      }
      if (selectParameter === "none") {
        return compare(condition, "none");
      }
      return compare(condition, type === "post" ? "product" : type);
    },
    _Preview: (condition, { storage }) =>
      byQuery({
        ...condition,
        selectParameter: "dypreview",
        selectParameter2: condition.selectParameter,
      }) ||
      (Boolean(condition.selectParameter) &&
        storedValue(
          { ...condition, selectParameter2: condition.selectParameter },
          storage.read("_dy_preview_")
        )),
    _ProductFeaturesViews: byProductDetails,
    _ProductPage(condition, runtime) {
      const sku = runtime.context()?.data?.[0];
      if (!["post", "product"].includes(typeOf(runtime))) {
        return false;
      }
      return sku === undefined
        ? condition.selectMethod === "not_equals"
        : Boolean(condition.selectParameter) && compare(condition, lower(sku));
    },
    _ProductPurchased: byInterest("purchase"),
    _ProductViewed: byInterest("view"),
    _RVCount: (condition, { state }) => compare(condition, state.rvCount || 0),
    _Random: ({ selectParameter }) => 100 * random() < number(selectParameter),
    _Referrer(condition) {
      const address = withoutHash(
        withoutProtocol(document.referrer.toLowerCase())
      );
      const whole =
        condition.includeUrlParams || condition.selectMethod === "regexp";
      const wanted = lower(condition.selectParameter);
      return matches(
        condition.selectMethod,
        withoutSlash(
          condition.includeUrlParams ? address : withoutQuery(address)
        ),
        withoutSlash(whole ? wanted : withoutQuery(withoutProtocol(wanted)))
      );
    },
    _Region: byLocation("geoRegionCode"),
    _ScreenSize: (condition) =>
      isOrIsNot(condition, windows.get(Number(condition.parameter))),
    _SharedAudience: ({ hitCountMethod, parameter }, { state }) =>
      byHits(
        hitCountMethod,
        String(state.shrAud ?? "").includes(String(parameter))
      ),
    _TimeOfDay: byTimeOfDay,
    _TimeSince(condition, { counters }, campaign) {
      const name = String(condition.selectParameter).replaceAll(
        /\$\{smarttagid\}/giu,
        String(campaign ?? "")
      );
      const since = counters.read(name);
      if (!since || ![0, 1].includes(Number(condition.parameter))) {
        return false;
      }
      return matches(
        condition.hitCountMethod,
        Number(condition.parameter) === 0
          ? since.timeSince / 1000
          : since.sessionsSince,
        condition.hitCount
      );
    },
    _TrafficSource: (condition, { state }) =>
      state.trafficSource !== undefined &&
      compare(condition, lower(state.trafficSource)),
    _URLParam: byQuery,
    _VisitorType: ({ parameter }, { consent, state }) =>
      !consent.isOptedOut() && Boolean(parameter) === Boolean(state.isNewUser),
    _Weather: byWeather,
    _WeekDay: byWeekDay,
  } satisfies Record<string, Check>)
);

/** Check one page condition of a targeting rule. */
export const checkCondition = (
  type: string,
  condition: Condition | Fields,
  runtime: Runtime,
  campaign?: number
) => {
  try {
    return (
      checks.get(type)?.(prepare(fieldsOf(condition)), runtime, campaign) ??
      false
    );
  } catch {
    return false;
  }
};

/** Conditions that need what the server knows of the visitor. */
const serverConditions = new Set([
  "_Audience",
  "_City",
  "_Continent",
  "_Country",
  "_Date",
  "_FirstPageInSession",
  "_GlobalControlGroup",
  "_LocationBySpendData",
  "_Metadata",
  "_ProductFeaturesViews",
  "_ProductPurchased",
  "_ProductViewed",
  "_Region",
  "_SharedAudience",
  "_TimeOfDay",
  "_VisitorType",
  "_Weather",
  "_WeekDay",
]);
const perSession = new Set(["_DeviceBrand", "_DeviceType", "_TrafficSource"]);
export const needsServer = (type: string, isNewSession: boolean) =>
  !type.startsWith("_") ||
  serverConditions.has(type) ||
  (isNewSession && perSession.has(type));
