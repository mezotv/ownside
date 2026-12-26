import { isCallable } from "@ownside/core/callable";
import {
  compact,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { changePage, whenReady } from "./activation.js";
import { recordDecision } from "./campaigns.js";
import { setOptOut } from "./directives.js";
import type { EventFilter, Handler } from "./emitter.js";
import { activePages, registerPages } from "./page-states.js";
import { deactivate, updateTags } from "./pages.js";
import { addToReport } from "./performance.js";
import { setAttribute } from "./profile.js";
import { extendCatalog } from "./project.js";
import type { Campaign, EventDefinition, Project } from "./project.js";
import type { Decision } from "./records.js";
import type { Geography, Runtime } from "./runtime.js";
import {
  releaseEvents,
  trackCampaign,
  trackClick,
  trackCustom,
  trackView,
} from "./tracking.js";

export interface CustomEventCommand {
  eventId?: string;
  eventName: string;
  eventType?: undefined;
  /** Up to 15 simple values. */
  properties?: Fields;
  /** `revenue` is in cents. `value` and `quantity` are numbers too. */
  tags?: Fields;
  type: "event";
}
export type EventCommand =
  | CustomEventCommand
  | {
      eventData: Partial<EventDefinition> & { apiName: string; id: string };
      eventType: "click";
      type: "event";
    }
  | {
      eventData: { apiName: string; id: string };
      eventType: "pageview";
      type: "event";
    }
  | {
      eventData: {
        experimentId: string;
        isLayerConcluded?: boolean;
        isLayerHoldback?: boolean;
        layerId: string;
        variationId: string;
      };
      eventType: "decision";
      type: "event";
    };

/** The commands that `window.optimizely.push()` accepts as objects. */
export type ObjectCommand =
  | EventCommand
  | {
      filter?: EventFilter;
      handler: Handler;
      token?: string;
      type: "addListener";
    }
  | { token: string; type: "removeListener" }
  | { attributes: Fields; type: "user"; userId?: Value }
  | { isActive?: boolean; pageName: string; tags?: Fields; type: "page" }
  | { tags: Fields; type: "tags" }
  | {
      campaignId?: string;
      experimentId: string;
      type: "bucketVisitor";
      variationId?: string;
      variationIndex?: number | string;
    }
  | { isOptOut?: boolean; type: "optOut" }
  | { scope?: "tracking"; type: "disable" }
  | { cookieDomain: string; type: "cookieDomain" }
  | { cookieExpirationDays: number; type: "cookieExpiration" }
  | { isEnabled?: boolean; type: "extendCookieLifetime" }
  | { level?: string; match?: string; type: "log" }
  | { module: Fields; moduleName: string; type: "registerModule" }
  | { data: Partial<Project>; type: "load" }
  | { id: string; settings: Fields; type: "integrationSettings" }
  | { data: Geography; source: string; type: "dataFromSource" }
  | { canonicalOrigins: string[]; type: "waitForOriginSync" }
  | { eventData?: { data?: Fields; inRumSample?: boolean }; type: "rum" }
  | { states?: Record<string, boolean>; type: "initialViewStates" }
  | {
      type:
        | "activate"
        | "clientMetadata"
        | "disableCrossOrigin"
        | "holdEvents"
        | "loadEmbeddedEditor"
        | "microsnippetError"
        | "priorRedirectString"
        | "sendEvents";
    }
  | { ga4UserId: string; type: "ga4User" };
/** The older form: a name with arguments, such as `["trackEvent", "signup"]`. */
export type ListCommand = [name: string, ...args: Value[]];
export type Command = ObjectCommand | ListCommand | string;
type CommandName = ObjectCommand["type"];
type CommandOf<Name extends CommandName> = Extract<
  ObjectCommand,
  { type: Name }
>;

const minimumCookieDays = 90;
const daySeconds = 86_400;
const itemById = <Item extends { id: string }>(items: Item[], id: string) =>
  items.find((item) => item.id === id);
const nothing = () => {
  // Optimizely keeps this command for snippets that no longer use it.
};

const singleCampaign = ({
  experimentId,
  layerId,
  variationId,
}: Decision): Campaign => ({
  experiments: [
    {
      audienceIds: [],
      id: experimentId ?? "",
      variations: [{ actions: [], id: variationId ?? "" }],
    },
  ],
  id: layerId,
  integrationStringVersion: 1,
  policy: "single_experiment",
});
/** Prepare an event now, and return the function that tracks it. */
const eventTask = (runtime: Runtime, command: EventCommand): (() => void) => {
  switch (command.eventType) {
    case "click": {
      const { eventData } = command;
      const definition = {
        category: "other",
        ...eventData,
        eventType: "click",
      };
      return () => trackClick(runtime, definition);
    }
    case "pageview": {
      const { apiName, id } = command.eventData;
      const page = { apiName, category: "other", id };
      return () => trackView(runtime, page, {});
    }
    case "decision": {
      const {
        isLayerConcluded = false,
        isLayerHoldback = false,
        ...rest
      } = command.eventData;
      const decision = { ...rest, isLayerConcluded, isLayerHoldback };
      const ticket = { audienceIds: [] };
      return () => {
        recordDecision(runtime, decision, ticket);
        trackCampaign(runtime, decision, ticket, singleCampaign(decision));
      };
    }
    default: {
      const { eventId, eventName, properties, tags } = command;
      const definition = eventId
        ? {
            apiName: eventName,
            category: "other",
            eventType: "custom",
            id: eventId,
          }
        : undefined;
      updateTags(runtime);
      return () =>
        trackCustom(runtime, { definition, name: eventName, properties, tags });
    }
  }
};

const setAttributes = (runtime: Runtime, attributes: Fields = {}) => {
  const { dimensions } = runtime.catalog;
  const known = Object.values(dimensions);
  for (const [name, value] of Object.entries(attributes)) {
    const dimension =
      dimensions[name] ?? known.find(({ apiName }) => apiName === name);
    const item = compact({
      id: dimension && (dimension.segmentId || dimension.id),
      name: dimension?.apiName || undefined,
      value,
    });
    const path = ["custom", dimension?.id ?? name];
    const time = Date.now();
    whenReady(runtime, "postVisitorProfileLoad", () =>
      setAttribute(runtime, path, item, time)
    );
  }
};

const forceVariation = (
  runtime: Runtime,
  command: CommandOf<"bucketVisitor">
) => {
  const { buckets, catalog, save } = runtime;
  const { campaignId, experimentId, variationId, variationIndex } = command;
  if (Boolean(variationId) === (variationIndex !== undefined)) {
    throw new Error("One of a variationId or a variationIndex is required.");
  }
  if (!experimentId) {
    throw new Error("An experimentId is required.");
  }
  const campaign = campaignId
    ? catalog.campaigns[campaignId]
    : Object.values(catalog.campaigns).find(({ experiments }) =>
        itemById(experiments, experimentId)
      );
  const experiment = campaign && itemById(campaign.experiments, experimentId);
  const variation = variationId
    ? experiment && itemById(experiment.variations, variationId)
    : experiment?.variations[Number(variationIndex)];
  if (!campaign || !variation) {
    throw new Error(
      `Could not find the variation of experiment ${experimentId}`
    );
  }
  const { id } = campaign;
  buckets.variations[id] = {
    ...buckets.variations[id],
    [experimentId]: variation.id,
  };
  buckets.bandits[id] = {
    ...buckets.bandits[id],
    [experimentId]: {
      ...buckets.bandits[id]?.[experimentId],
      variationId: variation.id,
    },
  };
  save("buckets");
};

/** Leave every page and decide the campaigns from the beginning. */
export const beginActivation = (runtime: Runtime) => {
  if (runtime.directives.disabled) {
    return;
  }
  for (const { id } of activePages(runtime)) {
    const page = runtime.catalog.pages[id];
    if (page) {
      deactivate(runtime, page);
    }
  }
  runtime.pageStates = {};
  runtime.events.emit({ name: "activate", type: "lifecycle" }, true);
};

const handlers = {
  activate: beginActivation,
  addListener({ events }, { filter, handler, token }) {
    if (!isCallable(handler)) {
      throw new Error("A handler function must be supplied");
    }
    events.onPublic({ filter, handler, token });
  },
  bucketVisitor: forceVariation,
  clientMetadata: nothing,
  cookieDomain({ cookies }, { cookieDomain }) {
    cookies.domain = cookieDomain;
  },
  cookieExpiration({ cookies }, { cookieExpirationDays: days }) {
    cookies.age = daySeconds * Math.max(days, minimumCookieDays);
  },
  dataFromSource({ geography }, { data }) {
    geography.resolve(data);
  },
  disable({ directives }, { scope }) {
    if (scope && scope !== "tracking") {
      throw new Error(`Unknown "scope" for disable: ${String(scope)}`);
    }
    if (scope) {
      directives.tracking = false;
    } else {
      directives.disabled = true;
    }
  },
  disableCrossOrigin({ shared }) {
    shared.disabled = true;
  },
  event(runtime, command) {
    whenReady(runtime, "postActivate", eventTask(runtime, command));
  },
  extendCookieLifetime({ cookies }, { isEnabled = true }) {
    cookies.refresh = isEnabled;
  },
  ga4User: nothing,
  holdEvents({ tracker }) {
    tracker.canSend = false;
  },
  initialViewStates(runtime, { states = {} }) {
    registerPages(
      runtime,
      Object.entries(states).map(([id, isActive]) => ({ id, isActive }))
    );
  },
  integrationSettings({ catalog }, { id, settings }) {
    if (!id || !settings) {
      throw new Error("id and settings are required");
    }
    catalog.integrations[id] = { ...catalog.integrations[id], ...settings, id };
  },
  load(runtime, { data }) {
    runtime.catalog = extendCatalog(runtime.catalog, data);
  },
  loadEmbeddedEditor({ log }) {
    log.warn("The visual editor is remote code and is not available");
  },
  log({ log }, { level = "INFO", match = "" }) {
    log.configure(level, match);
  },
  microsnippetError: nothing,
  optOut(runtime, { isOptOut = true }) {
    setOptOut(runtime, isOptOut);
  },
  page(runtime, { isActive = true, pageName, tags }) {
    const page = Object.values(runtime.catalog.pages).findLast(
      ({ apiName }) => apiName === pageName
    );
    if (!page) {
      throw new Error(`Unknown page "${pageName}"`);
    }
    changePage(runtime, page, isActive, tags);
  },
  priorRedirectString: nothing,
  registerModule({ apiModules }, { module, moduleName }) {
    const name = `custom/${moduleName}`;
    if (apiModules.has(name)) {
      throw new Error(`Module name "${name}" is reserved`);
    }
    apiModules.set(name, module);
  },
  removeListener({ events }, { token }) {
    if (!token) {
      throw new Error("Must supply a token to removeListener");
    }
    events.off(token);
  },
  rum(runtime, { eventData = {} }) {
    addToReport(runtime, eventData.data ?? {});
  },
  sendEvents(runtime) {
    runtime.tracker.canSend = true;
    releaseEvents(runtime);
  },
  tags({ globalTags }, { tags }) {
    Object.assign(globalTags, tags);
  },
  user(runtime, { attributes }) {
    setAttributes(runtime, attributes);
  },
  waitForOriginSync({ shared }, { canonicalOrigins }) {
    if (!Array.isArray(canonicalOrigins) || !canonicalOrigins.every(isText)) {
      throw new Error("canonicalOrigins must be an array of strings");
    }
    shared.origins = canonicalOrigins;
  },
} satisfies {
  [Name in CommandName]: (runtime: Runtime, command: CommandOf<Name>) => void;
};

const revenueOf = (value: Value) => {
  const isNumeric =
    isNumber(value) || (isText(value) && String(Number(value)) === value);
  if (!isNumeric) {
    throw new Error(`tracker: Revenue ${String(value)} is not a number.`);
  }
  return Number(value);
};
/** Older pages pass revenue alone, or among the tags. */
const legacyTags = (value: Value): Fields => {
  if (!value) {
    return {};
  }
  if (!isFields(value)) {
    return { revenue: revenueOf(value) };
  }
  return "revenue" in value
    ? { ...value, revenue: revenueOf(value["revenue"]) }
    : value;
};
const geographyOf = (value: Value): Geography => {
  const data: object = isFields(value) ? value : {};
  // SAFETY: Every member is optional, and audiences check the values they read.
  return data as Geography;
};
/** Commands of the older form, in terms of the newer one. */
const legacy = new Map<string, (args: Value[]) => ObjectCommand | undefined>([
  [
    "activateGeoDelayedExperiments",
    ([data, source = "cdn3"]) => ({
      data: geographyOf(data),
      source: String(source),
      type: "dataFromSource",
    }),
  ],
  [
    "activateSiteCatalyst",
    ([options]) =>
      isFields(options) && options["sVariable"]
        ? {
            id: "adobe_analytics",
            settings: { sVariableReference: options["sVariable"] },
            type: "integrationSettings",
          }
        : undefined,
  ],
  [
    "disable",
    ([scope]) =>
      scope ? { scope: "tracking", type: "disable" } : { type: "disable" },
  ],
  ["log", ([isOn = true]) => ({ level: isOn ? "INFO" : "OFF", type: "log" })],
  [
    "optOut",
    ([isOptOut = true]) => ({ isOptOut: Boolean(isOptOut), type: "optOut" }),
  ],
  [
    "setCookieDomain",
    ([domain]) => ({ cookieDomain: String(domain), type: "cookieDomain" }),
  ],
  [
    "setCookieExpiration",
    ([days]) => ({
      cookieExpirationDays: Number(days),
      type: "cookieExpiration",
    }),
  ],
  [
    "setDimensionValue",
    ([name, value]) => ({
      attributes: { [String(name)]: value },
      type: "user",
    }),
  ],
  ["setGA4UserId", ([id]) => ({ ga4UserId: String(id), type: "ga4User" })],
  ["setUserId", () => ({ attributes: {}, type: "user" })],
  [
    "storeThirdPartyData",
    ([source, data]) => ({
      data: geographyOf(data),
      source: String(source),
      type: "dataFromSource",
    }),
  ],
  [
    "trackEvent",
    ([name, tags]) => ({
      eventName: String(name),
      tags: legacyTags(tags),
      type: "event",
    }),
  ],
]);
const bucketCommand = ([experiment, variation]: Value[]):
  | ObjectCommand
  | undefined => {
  if (!experiment || !variation) {
    return;
  }
  const experimentId = String(experiment);
  const type = "bucketVisitor";
  // Small numbers are the position of a variation, large ones are its ID.
  return Number(variation) > 256
    ? { experimentId, type, variationId: String(variation) }
    : { experimentId, type, variationIndex: String(variation) };
};
legacy.set("bucketVisitor", bucketCommand);
legacy.set("bucketUser", bucketCommand);

/** Commands that change how the client starts. They run before all others. */
const early = new Set([
  "clientMetadata",
  "cookieDomain",
  "disable",
  "load",
  "optOut",
  "rum",
]);
const isKnown = (name: string): name is CommandName =>
  Object.hasOwn(handlers, name);
const nameOf = (command: Command) => {
  if (String(command) === command) {
    return command;
  }
  return Array.isArray(command) ? String(command[0]) : undefined;
};
const execute = (runtime: Runtime, command: ObjectCommand) => {
  const handler: (target: Runtime, input: never) => void =
    handlers[command.type];
  // SAFETY: The table assigns each type the handler that accepts it.
  handler(runtime, command as never);
};

/** Run one command. The answer is false for input that is not a command. */
export const runCommand = (
  runtime: Runtime,
  command: Command,
  onlyEarly = false
) => {
  const { log, usage } = runtime;
  const isObject =
    command instanceof Object &&
    !Array.isArray(command) &&
    !isCallable(command);
  const name = isObject ? command.type : nameOf(command);
  if (name === undefined || (onlyEarly && !early.has(name))) {
    return false;
  }
  const isCommand = isObject ? isKnown(name) : legacy.has(name);
  if (!isCommand) {
    log.warn("No command has this name", name);
    return false;
  }
  try {
    if (isObject) {
      execute(runtime, command);
    } else {
      const translated = legacy.get(name)?.(listOf(command).slice(1));
      if (translated) {
        execute(runtime, translated);
      }
    }
    usage.call(isObject ? `v1.${name}` : name);
    runtime.save();
  } catch (error) {
    log.error(`The command ${name} failed`, String(error));
  }
  return true;
};
