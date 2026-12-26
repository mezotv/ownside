import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  numberOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { deserialize, loadBehavior, setForeign } from "./behavior-events.js";
import type { CustomerIdLocator } from "./project.js";
import type { LayerState, PerExperiment } from "./records.js";
import type { Runtime } from "./runtime.js";
import { isForeign, localData, ownerOf, personalName } from "./storage-keys.js";
import { loadTracker } from "./tracker-state.js";
import { globalValue, queryValue } from "./urls.js";
import {
  cookieNames,
  getCookie,
  removeCookie,
  setCookie,
} from "./visitor-cookies.js";
import { readData, storageKey, writeData } from "./visitor-data.js";

const locatedId = (type: string, name: string): Value => {
  switch (type) {
    case "cookie": {
      return getCookie(name);
    }
    case "js": {
      return globalValue(name);
    }
    case "localStorage": {
      return localStorage.getItem(name);
    }
    case "query": {
      return queryValue(name);
    }
    default: {
      return undefined;
    }
  }
};
/** The visitor ID that the page or an earlier visit supplies. */
export const currentVisitorId = (runtime: Runtime) => {
  const { catalog, usage } = runtime;
  const locator = catalog.visitorIdLocator;
  if (!locator) {
    return getCookie(cookieNames.visitor);
  }
  const value = locatedId(locator.type, locator.name);
  const usable = (isText(value) && value !== "") || Boolean(numberOf(value));
  usage.extras["errorCustomVisitorId"] = !usable;
  if (!usable) {
    throw new Error(`Failure to obtain visitor id from ${locator.type}`);
  }
  usage.feature("visitorIdLocatorType", [locator.type], String(value));
  return String(value);
};
/** Extra customer IDs that the prediction service receives. */
export const customerIds = (
  runtime: Runtime,
  locators: CustomerIdLocator[]
) => {
  const ids: Fields = {};
  for (const locator of locators) {
    const { dcp_datasource_id: source, name = "", type } = locator;
    if (locator.is_optimizely || !source) {
      continue;
    }
    const names = { js_variable: "js", query_param: "query" };
    const kind = Object.entries(names).find(([key]) => key === type)?.[1];
    try {
      const value =
        type === "uid"
          ? currentVisitorId(runtime)
          : locatedId(kind ?? type, name);
      if (isText(value) || isNumber(value)) {
        ids[source] = value;
      }
    } catch {
      runtime.log.warn("Failed to read a customer ID", name);
    }
  }
  return ids;
};

export const keepVisitorId = (runtime: Runtime, id: string) => {
  if (id && (runtime.cookies.refresh || currentVisitorId(runtime) !== id)) {
    setCookie(runtime, cookieNames.visitor, id);
  }
};
/** Whether a stored entry belongs to this visitor or to everyone. */
export const isOwnKey = (runtime: Runtime, key: string) => {
  const owner = ownerOf(key);
  return !owner || owner === (runtime.visitor.id ?? currentVisitorId(runtime));
};

const compactState = (value: Value): LayerState => {
  const entry = fieldsOf(value);
  if (entry["layerId"]) {
    const state: object = entry;
    // SAFETY: Optimizely stores layer states in this form.
    return state as LayerState;
  }
  const text = (key: string) => (entry[key] ? String(entry[key]) : null);
  const audiences = entry["a"];
  return {
    decision: {
      experimentId: text("x"),
      isLayerHoldback: Boolean(entry["h"]),
      layerId: String(entry["i"]),
      variationId: text("v"),
    },
    decisionTicket: {
      audienceIds: Array.isArray(audiences) ? audiences.map(String) : [],
    },
    decisionTimestamp: Number(entry["t"]),
    layerId: String(entry["i"]),
    pageId: text("p") ?? undefined,
  };
};
/** Decisions apply per campaign, or per page for offer consistency. */
export const everyPage = "*";
const loadDecisions = (runtime: Runtime, states: LayerState[]) => {
  for (const state of states) {
    const { layerId } = state;
    // Stored data must not reach the prototype that every object shares.
    if (layerId === "__proto__") {
      continue;
    }
    const pageId = state.pageId || state.viewId;
    const place = pageId || everyPage;
    const known = runtime.decisions[layerId] ?? {};
    const current = known[place];
    if (
      !current ||
      Number(state.decisionTimestamp) > (current.decisionTimestamp ?? 0)
    ) {
      known[place] = { ...state, pageId };
    }
    runtime.decisions[layerId] = known;
  }
  runtime.save("decisions");
};
const listOfStates = (value: Value) =>
  Array.isArray(value) ? value.map(compactState) : [];

const mapOf = <Item>(value: Value) => {
  const stored: object = fieldsOf(value);
  // SAFETY: Optimizely stores these maps in this form.
  return stored as PerExperiment<Item>;
};
const mergeMaps = <Item>(
  first: PerExperiment<Item>,
  second: PerExperiment<Item>
) => {
  const merged = { ...first };
  for (const [key, items] of Object.entries(second)) {
    merged[key] = { ...merged[key], ...items };
  }
  return merged;
};
/** Combine stored choices with those that commands made before activation. */
export const mergeBuckets = (runtime: Runtime) => {
  const { buckets } = runtime;
  buckets.variations = mergeMaps(
    mapOf<string>(readData(runtime, "variation_map")),
    buckets.variations
  );
  buckets.bandits = mergeMaps(
    mapOf(readData(runtime, "contextual_mab")),
    buckets.bandits
  );
  const campaigns = fieldsOf(readData(runtime, "layer_map"));
  for (const [group, campaign] of Object.entries(campaigns)) {
    buckets.campaigns[group] ??= String(campaign);
  }
  runtime.save("buckets");
};

const restoreCustom = (runtime: Runtime, stored: Fields) => {
  const { dimensions } = runtime.catalog;
  const restored: Fields = {};
  for (const [key, value] of Object.entries(stored)) {
    if (!isFields(value)) {
      continue;
    }
    const item = { ...value };
    const named = Object.values(dimensions).find(
      ({ apiName }) => apiName === key
    );
    const known = named ?? dimensions[key];
    const adopted = !item["id"] && named;
    if (adopted) {
      item["id"] = named.segmentId || named.id;
    }
    if (!item["name"] && known?.apiName) {
      item["name"] = known.apiName;
    }
    restored[adopted ? named.id : key] = item;
  }
  return restored;
};
const loadProfile = (runtime: Runtime, value: Value) => {
  const stored = fieldsOf(value);
  const wrapped = Boolean(stored["profile"] && stored["metadata"]);
  const profile = { ...(wrapped ? fieldsOf(stored["profile"]) : stored) };
  if (profile["custom"]) {
    profile["custom"] = restoreCustom(runtime, fieldsOf(profile["custom"]));
  }
  runtime.visitor.profile = profile;
  runtime.visitor.metadata = wrapped ? fieldsOf(stored["metadata"]) : {};
  runtime.save("profile");
};

const dateOf = (dates: Fields, key: string) =>
  Number(fieldsOf(dates[key])["lastModified"] ?? 0);
/** Take attributes from another origin when they are newer than ours. */
const mergeForeignProfile = (runtime: Runtime, value: Value) => {
  const stored = fieldsOf(value);
  const theirs = fieldsOf(fieldsOf(stored["profile"])["custom"]);
  const theirDates = fieldsOf(fieldsOf(stored["metadata"])["custom"]);
  const { metadata, profile } = runtime.visitor;
  const ours = fieldsOf(profile["custom"]);
  const ourDates = fieldsOf(metadata["custom"]);
  const first = !Object.keys(ours).length;
  for (const [key, item] of Object.entries(theirs)) {
    const date = dateOf(theirDates, key);
    if (first || (date && date >= dateOf(ourDates, key))) {
      ours[key] = item;
      ourDates[key] = { lastModified: date || undefined };
    }
  }
  if (Object.keys(theirs).length) {
    profile["custom"] = ours;
    metadata["custom"] = ourDates;
    runtime.save("profile");
  }
};
const loadForeign = (runtime: Runtime, key: string) => {
  const name = personalName(key);
  if (!isForeign(key) || !name) {
    return;
  }
  if (key.indexOf(storageKey(runtime, name)) <= 0) {
    return;
  }
  const value = parseValue(localData.read(key));
  const { buckets } = runtime;
  if (name === "events" || name === "event_queue") {
    setForeign(runtime, name, key, deserialize(value));
  } else if (name === "layer_states") {
    loadDecisions(runtime, listOfStates(value));
  } else if (name === "variation_map") {
    buckets.variations = mergeMaps(mapOf<string>(value), buckets.variations);
    runtime.save("buckets");
  } else if (name === "contextual_mab") {
    buckets.bandits = mergeMaps(mapOf(value), buckets.bandits);
    runtime.save("buckets");
  } else if (name === "visitor_profile") {
    mergeForeignProfile(runtime, value);
  }
};
/** Read what the visitor did on other origins of this account. */
export const loadForeignData = (runtime: Runtime) => {
  for (const key of localData.keys()) {
    if (localData.read(key)) {
      loadForeign(runtime, key);
    }
  }
};

const loadVisitor = (runtime: Runtime) => {
  loadBehavior(
    runtime,
    readData(runtime, "events"),
    readData(runtime, "event_queue")
  );
  runtime.decisions = {};
  loadDecisions(
    runtime,
    listOfStates(readData(runtime, "layer_states"))
      .filter((state) => state.decision)
      .map((state) => ({ ...state, namespace: runtime.catalog.namespace }))
  );
  const session = fieldsOf(readData(runtime, "session_state"));
  runtime.session = {
    sessionId: session["sessionId"] ? String(session["sessionId"]) : null,
    timestamp: Number(session["lastSessionTimestamp"] ?? 0),
  };
  runtime.save("session");
  loadProfile(runtime, readData(runtime, "visitor_profile"));
  loadTracker(runtime, readData(runtime, "tracker_optimizely"));
  loadForeignData(runtime);
  removeCookie(cookieNames.sessionState);
};

/** Select the visitor and load everything that is stored about them. */
export const setVisitor = (runtime: Runtime, id: string) => {
  const { catalog, directives, log, shared, visitor } = runtime;
  if (visitor.id !== id) {
    visitor.id = id;
    loadVisitor(runtime);
    for (const key of localData.keys()) {
      if (!isForeign(key) && !isOwnKey(runtime, key)) {
        localData.remove(key);
      }
    }
    shared.connection?.remove(id);
  }
  if (!catalog.visitorIdLocator) {
    try {
      keepVisitorId(runtime, id);
    } catch (error) {
      log.error("Unable to keep the visitor ID, tracking is off");
      directives.tracking = false;
      throw error;
    }
  }
  const now = Date.now();
  const { session } = runtime;
  if (!session.sessionId || now - session.timestamp > 1_800_000) {
    session.sessionId = crypto.randomUUID();
  }
  session.timestamp = now;
  runtime.save("session");
};
export const newVisitorId = () => `oeu${Date.now()}r${Math.random()}`;

/** The profile without the events, which have their own entry, and segments. */
const storedProfile = ({ visitor }: Runtime) => {
  const { events: _events, segments: _segments, ...profile } = visitor.profile;
  return { metadata: visitor.metadata, profile };
};
export const saveArea = {
  buckets(runtime: Runtime) {
    const { bandits, campaigns, variations } = runtime.buckets;
    writeData(runtime, "variation_map", JSON.stringify(variations));
    writeData(runtime, "layer_map", JSON.stringify(campaigns));
    writeData(runtime, "contextual_mab", JSON.stringify(bandits));
  },
  decisions(runtime: Runtime) {
    const { namespace } = runtime.catalog;
    const states = Object.values(runtime.decisions)
      .flatMap((byPage) => Object.values(byPage))
      .filter((state) => state.namespace === namespace)
      .map(({ namespace: _namespace, ...state }) => state);
    writeData(runtime, "layer_states", JSON.stringify(states));
  },
  profile(runtime: Runtime) {
    const text = JSON.stringify(storedProfile(runtime));
    writeData(runtime, "visitor_profile", text);
  },
  session(runtime: Runtime) {
    const { sessionId, timestamp } = runtime.session;
    const state = { lastSessionTimestamp: timestamp, sessionId };
    writeData(runtime, "session_state", JSON.stringify(state));
  },
};
