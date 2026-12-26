import { compact, fieldsOf, isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { behaviorCounts, behaviorEvents } from "./behavior-events.js";
import { customBehavior } from "./behavior-queries.js";
import { readPath, setAttribute } from "./profile.js";
import type { BehaviorAttribute } from "./project.js";
import type { Runtime } from "./runtime.js";
import { queryValue } from "./urls.js";
import { readUserAgent } from "./user-agent.js";

interface Provider {
  get?: (runtime: Runtime) => Value;
  /** Read only when an audience of a campaign needs the value. */
  isLazy?: boolean;
  /** Keep the first value for this visitor. */
  isSticky?: boolean;
  name: string;
  /** Send the value to Optimizely as a visitor attribute. */
  tracked?: boolean;
}

export const referrerOf = ({ redirect }: Runtime) =>
  redirect.relay?.referrer || document.referrer;

const searchEngines = [
  /google\.\w{2,3}(?:\.\w{2,3})?\/(?:search|url)/u,
  /bing\.\w{2,3}(?:\.\w{2,3})?\/(?:search|url)/u,
  /yahoo\.\w{2,3}(?:\.\w{2,3})?\/search/u,
  /baidu\.\w{2,3}(?:\.\w{2,3})?\//u,
  /https:\/\/(?:www)?\.(?:google|bing)\..*?\/?$/u,
  /https:\/\/search\.yahoo\..*?\/?$/u,
];
const campaignParameters = [
  "utm_source",
  "utm_campaign",
  "gclid",
  "otm_source",
];
const domainOf = (address: string) =>
  /:\/\/(?:www\d?\.)?(?<domain>.[^/:]+)/u.exec(address)?.groups?.["domain"] ??
  "";
const sourceType = (runtime: Runtime) => {
  if (campaignParameters.some((name) => queryValue(name))) {
    return "campaign";
  }
  const referrer = referrerOf(runtime);
  if (searchEngines.some((pattern) => pattern.test(referrer))) {
    return "search";
  }
  return referrer && domainOf(referrer) !== domainOf(location.href)
    ? "referral"
    : "direct";
};
const agent = () =>
  readUserAgent(
    navigator.userAgent,
    navigator.maxTouchPoints,
    "standalone" in navigator
  );
const deviceTypes = new Set(["desktop_laptop", "phone", "tablet"]);

const providers: Provider[] = [
  { get: ({ visitor }) => visitor.id, name: "visitorId" },
  { get: behaviorEvents, name: "events" },
  { get: customBehavior, name: "customBehavior", tracked: true },
  {
    get(runtime) {
      const [first] = behaviorEvents(runtime);
      return !first || first.si === 0;
    },
    name: "first_session",
    tracked: true,
  },
  {
    get: () => agent().browser.id,
    isSticky: true,
    name: "browserId",
    tracked: true,
  },
  { get: () => agent().browser.version, name: "browserVersion" },
  {
    get: () => queryValue("utm_campaign"),
    isSticky: true,
    name: "campaign",
    tracked: true,
  },
  { name: "custom", tracked: true },
  { get: () => agent().device, isSticky: true, name: "device", tracked: true },
  {
    get() {
      const { deviceType } = agent();
      return deviceTypes.has(deviceType) ? deviceType : "other";
    },
    isSticky: true,
    name: "device_type",
    tracked: true,
  },
  { get: () => navigator.language, name: "language" },
  {
    get() {
      const { platform } = agent();
      return compact({ name: platform.name, version: platform.version });
    },
    isSticky: true,
    name: "platform",
  },
  {
    get: (runtime) => referrerOf(runtime) || null,
    isSticky: true,
    name: "referrer",
    tracked: true,
  },
  {
    get(runtime) {
      const current = runtime.visitor.profile["source_type"];
      const source = sourceType(runtime);
      // A direct visit does not replace the source of an earlier one.
      return !current || source !== "direct" ? source : undefined;
    },
    name: "source_type",
    tracked: true,
  },
  {
    get: () => Date.now(),
    isLazy: true,
    name: "currentTimestamp",
    tracked: true,
  },
  {
    get: () => new Date().getTimezoneOffset(),
    isLazy: true,
    name: "offset",
    tracked: true,
  },
];

const fill = (runtime: Runtime, provider: Provider) => {
  const { get, isSticky, name } = provider;
  const known = runtime.visitor.profile[name] !== undefined;
  if (!get || (isSticky && known)) {
    return;
  }
  try {
    const value = get(runtime);
    if (value !== undefined) {
      setAttribute(runtime, [name], value);
    }
  } catch {
    runtime.log.warn("Failed to read a visitor attribute", name);
  }
};
const locate = async (runtime: Runtime) => {
  const { location: place } = await runtime.geography.promise;
  if (place && !runtime.signal.aborted) {
    setAttribute(runtime, ["location"], place);
  }
};
const addSegments = async (
  runtime: Runtime,
  source: Promise<string[] | undefined>
) => {
  const segments = await source;
  if (segments && !runtime.signal.aborted) {
    setAttribute(runtime, ["segments"], segments);
  }
};
/** Read everything that describes the visitor and this visit. */
export const fillProfile = (runtime: Runtime) => {
  const { segments, visitor } = runtime;
  if (Array.isArray(segments)) {
    setAttribute(runtime, ["segments"], segments);
  } else if (segments) {
    visitor.pending.set("segments", addSegments(runtime, segments));
  }
  const pending = locate(runtime);
  visitor.pending.set("location", pending);
  for (const provider of providers) {
    if (!provider.isLazy) {
      fill(runtime, provider);
    }
  }
  return pending;
};
/** Read the values that change so often that only audiences ask for them. */
export const fillLazily = (runtime: Runtime, conditionTypes: Set<string>) => {
  const names = new Set(conditionTypes);
  if (names.has("time_and_day")) {
    names.add("currentTimestamp");
  }
  for (const provider of providers) {
    if (provider.isLazy && names.has(provider.name)) {
      fill(runtime, provider);
    }
  }
};

export interface Feature {
  id: string | null;
  name: string;
  type: string;
  value: Value;
}
const text = (value: Value, fallback: string) =>
  value === undefined ? fallback : String(value);
const featuresOf = (name: string, value: Value): Feature[] => {
  const items = isFields(value)
    ? Object.entries(value).map(([key, item]) => {
        const {
          id,
          name: label,
          type,
          value: own,
        } = isFields(item) ? item : { value: item };
        return {
          id: isPresent(id) ? String(id) : null,
          name: text(label, key),
          type: text(type, name),
          value: own,
        };
      })
    : [{ id: null, name: "", type: name, value }];
  return items.filter((item) => Boolean(item.value));
};

/** Every behavior count that the published contextual bandits use. */
const banditCounts = (runtime: Runtime): Feature[] => {
  const attributes = new Map<string, BehaviorAttribute>();
  for (const campaign of Object.values(runtime.catalog.campaigns)) {
    for (const { experimentMetadata } of campaign.experiments) {
      const list = experimentMetadata?.cmabAttributes?.vbaAttributes ?? [];
      for (const attribute of list) {
        if (attribute.featureName && !attributes.has(attribute.featureName)) {
          attributes.set(attribute.featureName, attribute);
        }
      }
    }
  }
  return attributes.size
    ? behaviorCounts([...attributes.values()], behaviorEvents(runtime)).map(
        ({ id, type, value }) => ({ id, name: id, type, value })
      )
    : [];
};
/** The visitor attributes that go to Optimizely with every event. */
export const visitorFeatures = (runtime: Runtime) => {
  const { profile } = runtime.visitor;
  const features = providers
    .filter(({ tracked }) => tracked)
    .flatMap(({ name }) => featuresOf(name, profile[name]));
  return [...features, ...banditCounts(runtime)];
};

export const customValue = ({ visitor }: Runtime, id: string) => {
  const item: Value = readPath(visitor.profile, ["custom", id]);
  return isFields(item) ? item["value"] : item;
};
export const customAttributes = ({ visitor }: Runtime): Fields =>
  fieldsOf(visitor.profile["custom"]);
