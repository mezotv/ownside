import { isCallable } from "@ownside/core/callable";
import { cookieEntries } from "@ownside/core/cookies";
import { isFormToken } from "@ownside/core/forms";
import { isPresent, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { idList } from "./configs.js";
import type { DynamicParameter, PixelConfig, TradeDeskEvent } from "./types.js";

type PageValue = Value | (() => Value);
type Scope = Record<string, PageValue>;
type Resolution =
  | { ok: false; reason: "not-found" | "template" | "unsafe" }
  | {
      ok: false;
      reason: "function-empty" | "function-threw" | "not-a-function";
    }
  | { ok: true; value: string; via: "form field" | "function" | "variable" };

const path = /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*$/iu;
const call = /^(?<name>[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*)\(\)$/iu;
// Tag managers leave these behind when they cannot fill in a value.
const templates = [
  /^\{.+\}$/su,
  /^<%.+%>$/su,
  /^%%.+%%$/su,
  /^%p\w+\s*[=!\d]+\s*;?$/u,
  /^%[^%\s]+%$/u,
  /^\[.+\]$/su,
  /^\(.+\)$/su,
  /^["'].+["']$/su,
];

/** Settings from outside the page can name any field, but never a password or a form token. */
const isSecret = (element: Element) =>
  isFormToken(element) ||
  element.matches('[type="password" i], [autocomplete*="password" i]');

const lookup = (name: string) => {
  // SAFETY: The value is only turned into text or called without arguments.
  let current: object | PageValue = window;
  for (const key of name.split(".")) {
    if (
      !isPresent(current) ||
      (current instanceof Element && isSecret(current))
    ) {
      return;
    }
    try {
      // SAFETY: Reading a missing member of any value gives undefined.
      current = (current as Scope)[key];
    } catch {
      return;
    }
  }
  // SAFETY: The path has at least one part, so this is no longer the window.
  return current as PageValue;
};
const callPage = (value: PageValue): Resolution => {
  if (!isCallable(value)) {
    return { ok: false, reason: "not-a-function" };
  }
  try {
    const result = value();
    return isPresent(result)
      ? { ok: true, value: String(result), via: "function" }
      : { ok: false, reason: "function-empty" };
  } catch {
    return { ok: false, reason: "function-threw" };
  }
};

/** Read a value from the page by its variable path, function or form field name. */
export const resolvePageValue = (name: string): Resolution => {
  const called = call.exec(name)?.groups?.name;
  if (called) {
    return callPage(lookup(called));
  }
  const isPath = path.test(name);
  const found = isPath ? lookup(name) : undefined;
  if (isCallable(found)) {
    return callPage(found);
  }
  if (isPresent(found)) {
    return { ok: true, value: String(found), via: "variable" };
  }
  const field = document.querySelector<HTMLInputElement>(
    `[name="${CSS.escape(name)}"]`
  );
  if (field?.value && !isSecret(field)) {
    return { ok: true, value: field.value, via: "form field" };
  }
  if (isPath) {
    return { ok: false, reason: "not-found" };
  }
  const isTemplate = templates.some((template) => template.test(name));
  return { ok: false, reason: isTemplate ? "template" : "unsafe" };
};

/** Fill parameters from the page. Values that the event already has win. */
const fillDynamic = (event: Fields, config: PixelConfig) => {
  const problems = new Set<string>();
  const rules = (idList(event.pixel_ids) ?? []).flatMap(
    (pixel) => config.dynamicParams.get(pixel) ?? []
  );
  for (const { evaluatedParameter: name, parameterValue: source } of rules) {
    const result = source ? resolvePageValue(source) : undefined;
    if (result && !result.ok) {
      if (result.reason === "template" || result.reason === "unsafe") {
        problems.add(`${name}${result.reason[0]}`);
      }
    } else if (result && !["", "null", "undefined"].includes(result.value)) {
      if (event[name] === undefined) {
        event[name] = result.value;
      } else if (String(event[name]) !== result.value) {
        problems.add(`${name}m`);
      }
    }
  }
  if (problems.size > 0) {
    event.rt_dpme = [...problems].join(",");
  }
};

/** Read the visitor and session IDs of Google Analytics. Both must be present. */
const analyticsIds = (measurementId: string) => {
  const cookies = new Map(cookieEntries());
  const visitor = cookies.get("_ga")?.split(".") ?? [];
  const stream = measurementId.replace(/^G-/u, "");
  const session = cookies.get(`_ga_${stream}`)?.split(".") ?? [];
  const [prefix = "", , state = ""] = session;
  if (
    !visitor[0]?.startsWith("GA") ||
    visitor.length !== 4 ||
    !prefix.startsWith("GS")
  ) {
    return;
  }
  // The second version of the cookie joins named values with dollar signs.
  const id = prefix.includes("2") ? state.split("$")[0]?.slice(1) : state;
  return id ? { client: visitor.slice(2).join("."), session: id } : undefined;
};

/** Complete an event with what the matching init knows. */
export const completeEvent = (
  {
    advertiserId,
    merchantId,
    pixelIds,
    pixel_id: pixelId,
    tracker_id: trackerId,
    upixel_id: universalId,
    ...params
  }: TradeDeskEvent,
  config: PixelConfig,
  address: () => string
): Fields => {
  const event: Fields = { ...params };
  event.adv ??= advertiserId;
  event.merchant_id ??= merchantId;
  if (config.merchantId !== undefined && !event.merchant_id) {
    event.merchant_id = config.merchantId;
  } else if (config.advertiserId !== undefined && !event.adv) {
    event.adv = config.advertiserId;
  }
  const ids = config.ga4MeasurementId
    ? analyticsIds(config.ga4MeasurementId)
    : undefined;
  if (ids) {
    event.ga_client_id = ids.client;
    event.ga_session_id = ids.session;
  }
  if (config.enableDebug) {
    event.debug = "1";
  }
  event.data_processing_option ??= config.dataProcessingOption;
  event.pixel_ids =
    idList(event.pixel_ids) ??
    idList(pixelId ?? trackerId ?? universalId) ??
    idList(pixelIds) ??
    config.pixelIds;
  event.referrer_url ??= address();
  fillDynamic(event, config);
  return event;
};

const entities = new Map(
  Object.entries({
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  })
);
const decode = (value: Value) =>
  (isPresent(value) ? String(value) : "")
    .trim()
    .replaceAll(
      /&(?:#(?<decimal>\d+)|#x(?<hex>[\da-f]+)|(?<name>[a-z]+));/giu,
      (whole, decimal?: string, hex?: string, name?: string) => {
        const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
        return Number.isNaN(code)
          ? (entities.get(name ?? "") ?? whole)
          : String.fromCodePoint(Math.min(code, 0x10_ff_ff));
      }
    );
/** The Trade Desk stores these settings as HTML text. */
export const dynamicParameter = ({
  evaluatedParameter,
  parameterValue,
}: Fields | DynamicParameter): DynamicParameter => ({
  evaluatedParameter: decode(evaluatedParameter),
  parameterValue: decode(parameterValue),
});

/** Describe an event as address parameters, for browsers that block the request. */
export const fallbackParameters = (event: Fields) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(event)) {
    if (name === "pixel_ids" && Array.isArray(value)) {
      params.set(name, value.join(","));
    } else if (
      isPresent(value) &&
      value !== "" &&
      (isText(value) || !(value instanceof Object))
    ) {
      params.set(name, textOf(value) ?? String(value));
    }
  }
  return params;
};
