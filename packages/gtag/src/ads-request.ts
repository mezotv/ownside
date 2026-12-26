import { isFlag, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { describeCart, describeData, groupItems } from "./ad-items.js";
import {
  adSettings,
  canMeasure,
  developerFields,
  dataFieldsOf,
  withoutClicks,
} from "./ad-settings.js";
import { consentFields } from "./advertising-consent.js";
import { receivedClick } from "./click-partners.js";
import { countConversion } from "./click-storage.js";
import { limited, prefixOf } from "./clicks.js";
import { advertisingRelease } from "./context.js";
import type { Context } from "./context.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import {
  countBraids,
  countOlderClicks,
  describeClicks,
  olderClicks,
  savedBraids,
  savedClick,
} from "./saved-clicks.js";
import { usageOf } from "./usage.js";
import { textOfValue } from "./values.js";

const titleLimit = 256;

/** Parameters with a short name on every hit. */
const shortNames = new Map([
  ["client_id", "gacid"],
  ["currency", "currency_code"],
  ["event_id", "evnid"],
  ["ext_client_id", "excid"],
  ["session_id", "ecsid"],
  ["transaction_id", "oid"],
  ["user_id", "userId"],
  ["value", "value"],
]);
/** Parameters that only conversions report. */
const conversionNames = new Map([
  ["customer_lifetime_value", "vdltv"],
  ["delivery_postal_code", "delopc"],
  ["estimated_delivery_date", "oedeld"],
  ["new_customer", "vdnc"],
]);
/** Parameters of the cart that only purchases report. The first name wins. */
const purchaseNames: [string, string[]][] = [
  ["dscnt", ["discount"]],
  ["fcntr", ["merchant_feed_label", "aw_feed_country"]],
  ["flng", ["merchant_feed_language", "aw_feed_language"]],
  ["mid", ["merchant_id", "aw_merchant_id"]],
];
const elsewhere = new Set([
  ...shortNames.keys(),
  ...conversionNames.keys(),
  ...purchaseNames.flatMap(([, names]) => names),
  "customer_type",
  "debug_mode",
  "language",
  "page_location",
  "page_referrer",
  "page_title",
  "screen_resolution",
]);

const given = (value: Value) =>
  isPresent(value) && value !== "" ? textOfValue(value) : undefined;
const pick = (event: TagEvent, names: Iterable<readonly [string, string]>) =>
  Object.fromEntries(
    [...names].map(([name, short]) => [short, given(valueOf(event, name))])
  );

const languageFields = (event: TagEvent): Query => {
  const language = valueOf(event, "language");
  if (!isText(language)) {
    return {};
  }
  if (language.length === 5) {
    return { gl: language.slice(3), hl: language.slice(0, 2) };
  }
  return { hl: language.length === 2 ? language : undefined };
};

/** Cut a title so that its encoded form stays short, without splitting a character. */
const shortTitle = (title: string) => {
  let text = "";
  for (const character of title) {
    if (encodeURIComponent(text + character).length > titleLimit) {
      break;
    }
    text += character;
  }
  return text || undefined;
};

const addressFields = (event: TagEvent, redacts: boolean): Query => {
  const own = given(valueOf(event, "page_location"));
  const clean = (url?: string) => (url && redacts ? withoutClicks(url) : url);
  return {
    ref: clean(given(valueOf(event, "page_referrer") ?? event.page.referrer)),
    tiba: shortTitle(event.page.title),
    top: own && event.page.location.replace(/[?#].*$/u, ""),
    url: clean(own ?? event.page.location),
  };
};

/** What the hits of an event have in common. */
export const describeEvent = (
  context: Context,
  event: TagEvent,
  { account, auid, now }: { account: string; auid?: string; now: number }
): Query => {
  const { environment, linker, privacy } = context;
  const { redacts } = adSettings(event);
  const { height, width } = environment.screen;
  const restricted = valueOf(event, "restricted_data_processing");
  return {
    ...pick(event, shortNames),
    ...languageFields(event),
    ...addressFields(event, redacts && !canMeasure(context)),
    ...environment.hints,
    ...consentFields(context, event),
    ...developerFields(event),
    ...privacy.fields(),
    _dbg: valueOf(event, "debug_mode") === true ? "1" : undefined,
    _tu: usageOf(event),
    async: "1",
    auid,
    bg: "ffffff",
    cv: "11",
    delc: given(valueOf(event, "country")),
    en: event.name,
    frm: `${environment.frame}`,
    fst: `${now}`,
    gtm: advertisingRelease(
      "be",
      context,
      event,
      event.name === "gtag.config" ? account : undefined
    ),
    gtm_up: linker.incoming()._up === "1" ? "1" : undefined,
    guid: "ON",
    hn: "www.googleadservices.com",
    random: `${now}`,
    rcb: environment.lane,
    rdp: isFlag(restricted) ? `${Number(restricted)}` : undefined,
    shf: given(valueOf(event, "shipping")),
    u_h: `${height}`,
    u_w: `${width}`,
  };
};

const customData = (event: TagEvent): Fields =>
  Object.fromEntries(
    Object.entries(dataFieldsOf(event)).filter(([name]) => !elsewhere.has(name))
  );
const dataFields = (event: TagEvent): Fields => ({
  event: event.name,
  ...customData(event),
});

/** One text for each kind of business among the items of a remarketing event. */
export const remarketingData = (event: TagEvent) => {
  const data = describeData(dataFields(event));
  const groups = groupItems(valueOf(event, "items"));
  return groups.length > 0
    ? groups.map((group) =>
        [data, describeData(group)].filter(Boolean).join(";")
      )
    : [data];
};

/** Clicks from cookies and storage, for remarketing hits. */
export const remarketingClicks = (event: TagEvent): Query => {
  const { cookies, links } = adSettings(event);
  const clicks = describeClicks(prefixOf(cookies), {
    history: false,
    saved: links,
  });
  return { gclaw: clicks?.ids, gclaw_src: clicks?.sources };
};
/** Clicks that older versions of Google Analytics have saved. */
export const remarketingOlderClicks = (event: TagEvent): Query => {
  const { cookies, links } = adSettings(event);
  return links ? { gac: olderClicks(prefixOf(cookies)).gac } : {};
};

/** The source of the latest advertisement, and how long ago the visitor clicked it. */
export const sourceFields = (prefix: string, now: number): Query => {
  const source = savedClick("gs", prefix);
  return source
    ? {
        gclgs: source.id,
        gcllp: source.page,
        gclst: `${now - source.time * 1000}`,
      }
    : {};
};

const conversionClicks = (
  context: Context,
  event: TagEvent,
  { label, now }: { label: string; now: number }
): Query => {
  const { cookies, links, redacts } = adSettings(event);
  const prefix = prefixOf(cookies);
  const measured = canMeasure(context);
  const saved = measured && links;
  const braids = saved ? savedBraids(prefix) : [];
  const source = saved
    ? { ...sourceFields(prefix, now), ...countOlderClicks(label, cookies) }
    : {};
  if (braids.length > 0) {
    return {
      ...source,
      gclgb: braids.map(({ click }) => click.id).join("."),
      gclgb_src: braids.map(() => "0_1").join("."),
      mcov: countBraids(label, cookies),
    };
  }
  const clicks = describeClicks(prefix, {
    history: true,
    received: measured || redacts ? undefined : receivedClick(context),
    saved,
  });
  return {
    ...source,
    gclaw: clicks && !measured && redacts ? "0" : clicks?.ids,
    gclaw_src: clicks?.sources,
  };
};

/** What a conversion reports on top of the event. */
export const conversionFields = (
  context: Context,
  event: TagEvent,
  { label, now }: { label: string; now: number }
): Query => {
  const { cookies, links } = adSettings(event);
  // The conversion tag of a container has no event name of its own.
  const tagged = event.container !== undefined && event.name === "conversion";
  const purchase = tagged || event.name === "purchase";
  const first = (names: readonly string[]) =>
    names
      .map((name) => given(valueOf(event, name)))
      .find((text) => text !== undefined);
  return {
    ...pick(event, conversionNames),
    ...conversionClicks(context, event, { label, now }),
    ...(purchase && {
      ...Object.fromEntries(
        purchaseNames.map(([short, names]) => [short, first(names)])
      ),
      ...describeCart(valueOf(event, "items")),
      bttype: "purchase",
    }),
    data:
      describeData(tagged ? customData(event) : dataFields(event)) || undefined,
    gcl_ctr:
      canMeasure(context) && links
        ? countConversion(now + limited(cookies).expires * 1000, now)
        : undefined,
    gtm_ee: tagged ? undefined : "1",
    label,
  };
};
