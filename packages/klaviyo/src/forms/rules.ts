import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { seconds } from "../identity.js";
import type { Cart } from "./cart.js";
import { matchesCart } from "./cart.js";
import { readConditions } from "./conditions.js";
import { isMobile } from "./device.js";
import {
  closedForm,
  closedTeaser,
  displayCount,
  readSection,
} from "./history.js";
import { allowsPage } from "./patterns.js";
import { placeCodes } from "./places.js";
import type { Place } from "./places.js";
import type { Membership } from "./targeting.js";
import { inChannel, inGroups } from "./targeting.js";

/** An event of the profile that this page sent. */
export interface SeenEvent {
  metric: string;
  properties: Fields;
  time: number;
}
/** The product of the page, for forms about sold-out products. */
export interface Stock {
  isSoldOut: boolean;
  tags: readonly string[] | undefined;
}
/** What the rules know about the visit. */
export interface PageState extends Place {
  cart: Cart | undefined;
  events: readonly SeenEvent[];
  exiting: boolean;
  known: boolean;
  membership: Membership | undefined;
  /** The form that the page asked for. */
  requested: string | undefined;
  scrolled: number;
  stock: Stock | undefined;
  /** Seconds on the current page. */
  time: number;
  visits: number;
}
type Rule = (value: Value, state: PageState, formId: string) => boolean;

const units = new Map([
  ["seconds", 1],
  ["minutes", 60],
  ["hours", 3600],
  ["days", 86_400],
]);
const span = (value: Value, fallback: string) => {
  const { unit, value: amount } = isFields(value) ? value : { value };
  const size = units.get((textOf(unit) ?? fallback).toLowerCase());
  const count = Number(amount);
  return size && Number.isFinite(count) ? size * count : undefined;
};

/** Whether enough time went by since the visitor closed something. */
const isOver = (closed: Fields, value: Value, token: string | undefined) => {
  const time = numberOf(closed.lastCloseTime);
  const length = span(value, "days");
  const isNewGroup =
    token !== undefined && token !== closed.groupsQualificationToken;
  return (
    time === undefined ||
    length === undefined ||
    isNewGroup ||
    seconds() >= time + length
  );
};
const tokenOf = (state: PageState, formId: string) =>
  state.membership?.tokens.get(formId);

const texts = (value: Value) => listOf(value).filter((item) => isText(item));

const slack = 10_000;
const plain = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value)
    ? String(value).replaceAll(/\s/gu, " ").trim()
    : value;
/** Read what the properties of an event must be. No reader means that no event fits. */
const readFilter = (setting: Fields) => {
  const { properties, propertyConditions, propertyFilters } = setting;
  if (propertyConditions !== undefined && propertyConditions !== null) {
    return readConditions(propertyConditions);
  }
  const filters = listOf(propertyFilters).map(fieldsOf);
  // Klaviyo sends this name when the conditions are too new for the script.
  if (
    filters.some(
      ({ property }) => property === "$klaviyo_property_conditions_unsupported"
    )
  ) {
    return;
  }
  const wanted = Array.isArray(propertyFilters)
    ? filters.map(({ property, value }) => [String(property), value] as const)
    : Object.entries(fieldsOf(properties));
  return (own: Fields) =>
    wanted.every(([name, value]) => plain(own[name]) === plain(value));
};
const hasEvent: Rule = (value, { events }) => {
  const setting = fieldsOf(value);
  const metric = textOf(setting.metric);
  const delay = setting.delay ?? 0;
  const fits = readFilter(setting);
  if (!metric?.trim() || !isNumber(delay) || delay < 0 || !fits) {
    return false;
  }
  const now = Date.now();
  return events.some((event) => {
    const age = now - event.time;
    return (
      event.metric === metric &&
      age >= delay * 1000 &&
      age <= delay * 1000 + slack &&
      fits(event.properties, now)
    );
  });
};

const isSoldOut: Rule = (value, { stock }) => {
  const { excludeOnTags, includeOnTags } = fieldsOf(value);
  const { tags } = stock ?? {};
  const hasTag = (list: Value) =>
    texts(list).some((tag) => tags?.includes(tag));
  return (
    (isFlag(value) || isFlag(fieldsOf(value).enabled)) &&
    stock?.isSoldOut === true &&
    (!tags ||
      (!hasTag(excludeOnTags) &&
        (listOf(includeOnTags).length === 0 || hasTag(includeOnTags))))
  );
};

const engagement: Rule = (value, _state, formId) => {
  const { engagement: kind, formIds, lookback } = fieldsOf(value);
  const field = { SUBMITTED: "lastSubmitTime", VIEWED: "lastCloseTime" }[
    textOf(kind) ?? ""
  ];
  if (!field) {
    return true;
  }
  const listed = texts(formIds);
  const length = isFields(lookback) ? span(lookback, "days") : undefined;
  return !Object.entries(readSection("disabledForms")).some(([id, entry]) => {
    const time = numberOf(fieldsOf(entry)[field]);
    return (
      id !== formId &&
      (listed.length === 0 || listed.includes(id)) &&
      time !== undefined &&
      (length === undefined || seconds() <= time + length)
    );
  });
};

const rules = {
  BACK_IN_STOCK: isSoldOut,
  CART_CONTENT: (value, { cart }) => !!cart && matchesCart(cart, value),
  CHANNEL_TARGETING: (value, state, formId) =>
    inChannel(state.membership, value, state.known, formId),
  COOKIE_TIMEOUT: (value, state, formId) =>
    isOver(closedForm(formId), value, tokenOf(state, formId)),
  DELAY: (value, { time }) => time >= (Number(value) || 0),
  DESKTOP_MOBILE_TARGET: (value) =>
    value === "BOTH" || value === (isMobile() ? "MOBILE" : "DESKTOP"),
  ELEMENT_EXISTS: (value) => {
    try {
      return document.querySelector(String(value)) !== null;
    } catch {
      return false;
    }
  },
  EXISTING_USER: (value, { known }) => value !== true || !known,
  EXIT_INTENT: (_value, { exiting }) => exiting,
  FORM_ENGAGEMENT: engagement,
  GEO_IP: (value, state) => {
    const { blacklist, whitelist } = fieldsOf(value);
    const here = new Set(placeCodes(state));
    const isHere = (code: string) => here.has(code);
    const allowed = texts(whitelist);
    return (
      !texts(blacklist).some(isHere) &&
      (allowed.length === 0 || allowed.some(isHere))
    );
  },
  GROUPS_TARGETING: (value, state, formId) =>
    inGroups(state.membership, value, state.known, formId),
  JS_CUSTOM_TRIGGER: (_value, { requested }, formId) => requested === formId,
  MAX_DISPLAY_COUNT: (value, _state, formId) => {
    const count = numberOf(fieldsOf(value).count);
    return (
      count === undefined ||
      count < 1 ||
      count > 99 ||
      displayCount(formId) < count
    );
  },
  PAGE_VISITS: (value, { visits }) => visits >= Number(value),
  PROFILE_EVENT_TRACKED: hasEvent,
  SCROLL_PERCENTAGE: (value, { scrolled }) =>
    Math.floor(scrolled) >= Number(value),
  SUPPRESS_SUCCESS_FORM: (value, _state, formId) =>
    value !== true ||
    listOf(closedForm(formId).successActionTypes).length === 0,
  TEASER_TIMEOUT: (value, state, formId) => {
    const token = tokenOf(state, formId);
    return (
      isOver(closedTeaser(formId), value, token) &&
      isOver(closedForm(formId), value, token)
    );
  },
  URL_PATH_PATTERNS: (value) => {
    const { blacklist, whitelist } = fieldsOf(value);
    return allowsPage(
      texts(whitelist),
      texts(blacklist),
      new URL(location.href)
    );
  },
} satisfies Record<string, Rule>;
export const isKnownRule = (name: string): name is keyof typeof rules =>
  name in rules;

export type Trigger = readonly [name: string, value: Value];
/** Rules that wait for something to happen on the page. */
const delaying = new Set([
  "DELAY",
  "EXIT_INTENT",
  "PAGE_VISITS",
  "PROFILE_EVENT_TRACKED",
  "SCROLL_PERCENTAGE",
  "VIEWED_APP_SCREEN",
]);
export const isDelaying = ([name]: Trigger) => delaying.has(name);

/** Read the rules of a form. */
export const readTriggers = (settings: Fields): Trigger[] =>
  Object.entries(settings)
    .filter(([name]) => /^[A-Z_]+$/u.test(name))
    .map(([name, setting]) => {
      const { unit, value } = fieldsOf(setting);
      const isTimeout = name === "COOKIE_TIMEOUT" || name === "TEASER_TIMEOUT";
      return [name, isTimeout && unit ? { unit, value } : value] as const;
    });

export const passes = (
  [name, value]: Trigger,
  state: PageState,
  formId: string
) => {
  // Klaviyo shows a form in spite of a rule that its script does not know.
  if (!isKnownRule(name)) {
    return true;
  }
  const rule: Rule = rules[name];
  return rule(value, state, formId);
};
