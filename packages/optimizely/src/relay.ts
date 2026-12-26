import { fieldsOf, isFields, isText, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { toError } from "./emitter.js";
import type { LayerState, Relay } from "./records.js";
import type { Runtime } from "./runtime.js";
import {
  cookieNames,
  decode,
  rawCookie,
  setCookie,
} from "./visitor-cookies.js";

const lifetime = 5;
/** The names that the cookie uses. Values are text unless stated otherwise. */
const names = {
  a: "accountId",
  aId: "activationId",
  as: "decisionTicketAudienceIds",
  cN: "clientName",
  cV: "clientVersion",
  d: "decisionId",
  i: "visitorId",
  isv: "integrationStringVersion",
  l: "layerId",
  lN: "layerName",
  lP: "layerPolicy",
  n: "revision",
  ns: "namespace",
  p: "projectId",
  r: "referrer",
  s: "sessionId",
  t: "timestamp",
  v: "variationId",
  vId: "pageId",
  vN: "variationName",
  x: "experimentId",
  xN: "experimentName",
} satisfies Record<string, Exclude<keyof Relay, "integrationSettings">>;
const optional = [
  "clientName",
  "experimentId",
  "experimentName",
  "integrationSettings",
  "integrationStringVersion",
  "layerName",
  "pageId",
  "variationId",
  "variationName",
] as const satisfies (keyof Relay)[];
const settingsPrefix = "iS.";
const numeric = new Set(["integrationStringVersion", "timestamp"]);

const encode = (relay: Relay) => {
  const segments: string[] = [];
  for (const [short, name] of Object.entries(names)) {
    const value = relay[name];
    if (value === null) {
      continue;
    }
    segments.push(
      `${short}=${
        Array.isArray(value)
          ? value.map(encodeURIComponent).join(",")
          : encodeURIComponent(value)
      }`
    );
  }
  // Only Google Analytics settings can travel. Other integrations are skipped.
  const settings = relay.integrationSettings?.["google_analytics_4"];
  if (settings) {
    const text = encodeURIComponent(JSON.stringify(settings));
    segments.push(`${settingsPrefix}google_analytics_4=${text}`);
  }
  return segments.toSorted().join("&");
};
/** Hand the decision to the page that a redirect opens. */
export const saveRelay = (runtime: Runtime, relay: Relay) => {
  try {
    setCookie(runtime, cookieNames.redirect, encode(relay), {
      age: lifetime,
      encoded: true,
    });
  } catch (error) {
    runtime.events.fail(toError(error));
  }
};

const parse = (text: string) => {
  const record: Fields = {};
  const settings: Fields = {};
  for (const segment of text.split("&")) {
    const [key = "", value, ...rest] = segment.split("=");
    if (value === undefined || rest.length) {
      continue;
    }
    const short = decode(key);
    if (short.startsWith(settingsPrefix)) {
      const name = short.slice(settingsPrefix.length);
      settings[name] = parseValue(decode(value)) ?? null;
      record["integrationSettings"] = settings;
    }
    const name = Object.entries(names).find(([item]) => item === short)?.[1];
    if (name === "decisionTicketAudienceIds") {
      record[name] = value.split(",").map(decode);
    } else if (name) {
      record[name] = numeric.has(name) ? Number(decode(value)) : decode(value);
    }
  }
  for (const name of optional) {
    record[name] ??= null;
  }
  return record;
};
const isComplete = (record: Fields) =>
  Object.values(names).every((name) => record[name] !== undefined);

const stateOf = (relay: Relay): LayerState => {
  const pageId = relay.pageId ?? undefined;
  const { experimentId, layerId, variationId } = relay;
  return {
    decision: { experimentId, isLayerHoldback: false, layerId, variationId },
    decisionActivationId: relay.activationId,
    decisionEventId: relay.decisionId,
    decisionTicket: {
      activationId: relay.activationId,
      audienceIds: relay.decisionTicketAudienceIds,
      bucketingId: relay.visitorId,
      globalHoldback: 0,
      pageId,
      preferredVariationMap: undefined,
    },
    decisionTimestamp: relay.timestamp,
    layerId,
    namespace: relay.namespace,
    pageId,
    revision: relay.revision,
  };
};
/** Record a decision. A page replaces the state that covers every page. */
export const recordState = (runtime: Runtime, state: LayerState) => {
  const { decisions } = runtime;
  const { layerId, pageId } = state;
  const { "*": _everyPage, ...byPage } = decisions[layerId] ?? {};
  decisions[layerId] = pageId ? { ...byPage, [pageId]: state } : { "*": state };
  runtime.save("decisions");
};

/** Read the decision of the page before a redirect. */
export const loadRelay = (runtime: Runtime) => {
  const text = rawCookie(cookieNames.redirect);
  if (!text) {
    return;
  }
  const record = parse(text);
  if (!isComplete(record)) {
    runtime.log.error("The redirect cookie has missing fields");
    return;
  }
  const checked: object = record;
  // SAFETY: Every field is present, and parse() gives each one its type.
  const relay = checked as Relay;
  runtime.redirect.relay = relay;
  runtime.deferred.postVisitorProfileLoad.push(() =>
    recordState(runtime, stateOf(relay))
  );
};
/** The variation that caused a redirect to this page. */
export const redirectedVariation = ({ redirect: { relay } }: Runtime) =>
  relay && isText(relay.variationId)
    ? { experimentId: relay.experimentId, variationId: relay.variationId }
    : null;
export const settingsOf = (relay: Relay, name: string) => {
  const value = fieldsOf(relay.integrationSettings)[name];
  return isFields(value) ? value : undefined;
};
