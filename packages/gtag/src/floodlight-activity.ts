import { fieldsOf, isFields, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { adSettings, canMeasure, withoutClicks } from "./ad-settings.js";
import { sourceFields } from "./ads-request.js";
import { consentFields, developerIds } from "./advertising-consent.js";
import { analyticsClicks } from "./analytics-clicks.js";
import { displayClick, prefixOf, readAddress, searchClick } from "./clicks.js";
import { advertisingRelease } from "./context.js";
import type { Context } from "./context.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import {
  describeDisplayClicks,
  prefersBraids,
  savedBraids,
  savedClick,
} from "./saved-clicks.js";
import { usageOf } from "./usage.js";
import { textOfValue } from "./values.js";

/** Matrix parameters in the order of the address, already encoded. */
export type ActivityFields = ReadonlyMap<string, string>;

const methods = new Map([
  ["items_sold", [18]],
  ["per_session", [16]],
  ["standard", [14, 12]],
  ["transactions", [17]],
  ["unique", [15, 12]],
  ["unknown", [13]],
]);

export interface Activity {
  /** The activity tag string. */
  category?: string;
  /** The activity group string. */
  group?: string;
  method: string;
}

/** Read DC-1/group/activity+method. A bare account counts without an activity. */
export const parseActivity = (target: string): Activity | undefined => {
  const [, group, tag, ...rest] = target.split("/");
  if (group === undefined) {
    return { method: "unknown" };
  }
  const [category = "", method, ...extra] = (tag ?? "").split("+");
  const name = method === "" ? "unknown" : (method?.toLowerCase() ?? "");
  return rest.length === 0 && extra.length === 0 && methods.has(name)
    ? { category, group, method: name }
    : undefined;
};

const marker = "gtm";
const hintNames = "uaa uab uafvl uamb uam uap uapv uaw".split(" ");
const customName = /^u(?:[1-9]\d?|100)$/u;
const given = (value: Value) =>
  isPresent(value) && value !== "" ? textOfValue(value) : undefined;
const randomOrder = () => `${Math.floor(1e11 + Math.random() * (1e13 - 1e11))}`;

/** What the counting method makes of the event. */
const countFields = (event: TagEvent, method: string): Query => {
  switch (method) {
    case "standard": {
      return { ord: randomOrder() };
    }
    case "unique": {
      return { num: randomOrder(), ord: "1" };
    }
    case "per_session": {
      return { ord: given(valueOf(event, "session_id")) };
    }
    case "transactions":
    case "items_sold": {
      return {
        cost: given(valueOf(event, "value")),
        ord: given(valueOf(event, "transaction_id")),
        qty:
          method === "transactions" ? "1" : given(valueOf(event, "quantity")),
      };
    }
    default: {
      return {};
    }
  }
};

const productFields = [
  ["p", "price"],
  ["q", "quantity"],
] as const;

/** Products as i1:<id>|p1:<price>|q1:<quantity>, counted from one. */
const describeProducts = (event: TagEvent) => {
  const items = valueOf(event, "items");
  if (!Array.isArray(items)) {
    return;
  }
  const country = valueOf(event, "country");
  const language = valueOf(event, "language");
  const parts = items.flatMap((item, index) => {
    if (!isFields(item)) {
      return [];
    }
    const entries: [string, Value][] = [
      ["i", item.item_id ?? item.id ?? item.item_name],
      ...productFields.map(([letter, name]): [string, Value] => [
        letter,
        item[name],
      ]),
      ["c", country],
      ["l", language],
    ];
    return entries.flatMap(([letter, value]) => {
      const text = given(value);
      return text === undefined
        ? []
        : [`${letter}${index + 1}:${encodeURIComponent(text)}`];
    });
  });
  return parts.length > 0 ? parts.join("|") : undefined;
};

/** Custom variables u1 to u100, by name or through custom_map. */
const customVariables = (event: TagEvent): Query => {
  const { config, fields, shared } = event;
  const query: Query = {};
  for (const [name, source] of Object.entries(
    fieldsOf(valueOf(event, "custom_map"))
  )) {
    if (customName.test(name) && isText(source)) {
      const value = valueOf(event, source);
      query[name] = isPresent(value) ? textOfValue(value) : undefined;
    }
  }
  for (const name of Object.keys({ ...shared, ...config, ...fields })) {
    if (customName.test(name)) {
      const value = valueOf(event, name);
      query[name] = isPresent(value) ? textOfValue(value) : undefined;
    }
  }
  return query;
};

interface Clicks {
  fields: Entries;
  /** How the tag found the click on a display advertisement. */
  source?: string;
}
type Entries = [string, string | undefined][];

const searchNames = ["gclaw", "gac", "gclgb", "gacgb"] as const;
const searchFields = (
  prefix: string,
  { displayed, measured }: { displayed: boolean; measured: boolean }
): Query => {
  const address = prefix === "_gcl" ? readAddress() : undefined;
  const search = address && searchClick(address);
  const linked = [address?.wbraid, address?.gbraid].flatMap((id) => id ?? []);
  const older = (kind: "braid" | "click") =>
    measured && prefix === "_gcl" ? analyticsClicks(kind) : undefined;
  if (
    search === undefined &&
    !displayed &&
    (linked.length > 0 || prefersBraids(prefix))
  ) {
    const braids =
      linked.length > 0
        ? linked
        : savedBraids(prefix).map(({ click }) => click.id);
    return {
      gacgb: older("braid"),
      gclgb: braids.join(".") || undefined,
    };
  }
  return {
    gac: older("click"),
    gclaw: search ?? savedClick("aw", prefix)?.id,
  };
};

/** Clicks from the address of the page, or else from cookies. */
const clickFields = (
  context: Context,
  event: TagEvent,
  scripts: boolean
): Clicks => {
  const { cookies, links, redacts } = adSettings(event);
  if (!links) {
    return { fields: [] };
  }
  const prefix = prefixOf(cookies);
  const measured = canMeasure(context);
  const address = readAddress();
  const direct = prefix === "_gcl" ? displayClick(address) : undefined;
  const saved = measured ? describeDisplayClicks(prefix) : undefined;
  const display = direct ?? saved?.ids;
  const hidden = redacts && !measured;
  const sources = measured ? sourceFields(prefix, Date.now()) : {};
  const place = new URLSearchParams(location.search).has(
    address.dclid === direct ? "dclid" : "gclid"
  )
    ? "2_1"
    : "4_1";
  const search = searchFields(prefix, {
    displayed: display !== undefined,
    measured,
  });
  const found = direct ? place : (saved?.sources ?? "0_0");
  return {
    fields: [
      ["gcldc", display && hidden ? "0" : display],
      ["gclgs", sources.gclgs],
      ["gclst", sources.gclst],
      ["gcllp", sources.gcllp],
      ...(scripts
        ? searchNames.map((name): Entries[number] => [name, search[name]])
        : []),
    ],
    ...(display && { source: hidden ? "0_0" : found }),
  };
};

const withoutScripts = ({
  allow_custom_scripts: _scripts,
  ...fields
}: Fields): Fields => fields;

const usageAgain = ({ config, fields, shared }: TagEvent, flags: number[]) =>
  usageOf(
    {
      config: withoutScripts(config),
      fields: withoutScripts(fields),
      shared: withoutScripts(shared),
    },
    flags
  );

export interface ActivityOptions {
  activity: Activity;
  auid?: string;
  /** The same activity as it was sent without consent. */
  known?: ActivityFields | undefined;
  /** Hashed contact details. */
  match?: Query | undefined;
  scripts: boolean;
  source: string;
}

/** What precedes the release of the tag. A later grant updates these in place. */
const leadingFields = (
  context: Context,
  event: TagEvent,
  { activity, auid, known, match, source }: ActivityOptions,
  clicks: Entries
): Entries => {
  const { environment, linker, privacy } = context;
  const { npa, pscdl, _ng: region } = consentFields(context, event);
  const {
    gdpr,
    gdpr_consent: consentText,
    gpp,
    gpp_sid: sections,
  } = privacy.fields();
  const flags = methods.get(activity.method) ?? [];
  const counted = known ? {} : countFields(event, activity.method);
  return [
    ["src", source],
    ["type", activity.group],
    ["cat", activity.category],
    ["rcb", environment.lane],
    ["excid", given(valueOf(event, "ext_client_id"))],
    ["evnid", given(valueOf(event, "event_id"))],
    ["qty", counted.qty],
    ["cost", counted.cost],
    ["ord", counted.ord],
    ["num", counted.num],
    ...["u", "tran", "match_id"].map((name): Entries[number] => [
      name,
      given(valueOf(event, name)),
    ]),
    ["gcu", known && "1"],
    ["gdpr", gdpr],
    ["gdpr_consent", consentText],
    ["npa", npa],
    ["auiddc", auid],
    ...clicks,
    ["mid", given(valueOf(event, "merchant_id"))],
    ["fcntr", given(valueOf(event, "merchant_feed_label"))],
    ["flng", given(valueOf(event, "merchant_feed_language"))],
    ...Object.entries(customVariables(event)),
    ["gdid", developerIds(event)],
    ["_ng", region],
    ...hintNames.map((name): Entries[number] => [
      name,
      environment.hints[name],
    ]),
    ["pscdl", pscdl],
    ["frm", `${environment.frame}`],
    ["user_data_mode", match?.ec_mode],
    ["gtm_up", linker.incoming()._up === "1" ? "1" : undefined],
    ["gpp", gpp],
    ["gpp_sid", sections],
    ["_tu", known ? usageAgain(event, flags) : usageOf(event, flags)],
  ];
};

const pageFields = (event: TagEvent, hidden: boolean) => {
  const clean = hidden ? withoutClicks : (url: string) => url;
  const referrer = given(valueOf(event, "page_referrer") ?? document.referrer);
  const page =
    event.container === undefined
      ? location.href.replace(/#.*$/u, "")
      : given(event.fields.oref);
  return {
    oref: page && clean(page),
    ref: referrer && clean(referrer),
  };
};

/** Put the parameters of an activity in the order that Floodlight tags use. */
export const describeActivity = (
  context: Context,
  event: TagEvent,
  options: ActivityOptions
): ActivityFields => {
  const { known, match, scripts } = options;
  const { redacts } = adSettings(event);
  const clicks = clickFields(context, event, scripts);
  const {
    dma,
    dma_cps: platforms,
    gcd,
    gcs,
    tcfd,
  } = consentFields(context, event);
  const fields = new Map<string, string>();
  const put = (name: string, value?: string) => {
    if (value !== undefined) {
      fields.set(name, encodeURIComponent(value));
    }
  };
  for (const [name, value] of known ?? []) {
    if (name === marker) {
      break;
    }
    fields.set(name, value);
  }
  for (const [name, value] of leadingFields(
    context,
    event,
    options,
    clicks.fields
  )) {
    put(name, value);
  }
  const page = pageFields(event, redacts && !canMeasure(context));
  put(marker, advertisingRelease("fe", context, event));
  put("gcs", gcs);
  put("gcd", gcd);
  put("dma_cps", platforms);
  put("gcldc_src", clicks.source);
  put("dma", dma);
  put("dc_fmt", "");
  put("tcfd", tcfd);
  const products = ["items_sold", "transactions"].includes(
    options.activity.method
  )
    ? describeProducts(event)
    : undefined;
  if (products) {
    fields.set("prd", products);
  }
  put("epver", "2");
  put("ref", page.ref);
  put("~oref", page.oref);
  for (const [name, value] of Object.entries(
    fieldsOf(valueOf(event, "dc_custom_params"))
  )) {
    if (isPresent(value)) {
      put(
        name === "~oref" ? name : encodeURIComponent(name),
        textOfValue(value)
      );
    }
  }
  put("em", match?.em);
  put("emd", match?.emd);
  return fields;
};

/** The address after the name of the endpoint. */
export const activityUrl = (
  fields: ActivityFields,
  format: string,
  { _dc_test: test, dc_random: random }: Record<string, string> = {}
) => {
  const { "~oref": page, ...rest } = Object.fromEntries(fields);
  const parts = Object.entries({ ...rest, dc_fmt: format }).map(
    ([name, value]) => `${name}=${value}`
  );
  if (random) {
    parts.push(`dc_random=${random}`);
  }
  if (test) {
    parts.push(`_dc_test=${test}`);
  }
  if (page !== undefined) {
    parts.push(`~oref=${page}`);
  }
  return `${parts.join(";")}?`;
};
