import { copyItem } from "./data-layer.js";
import { isItems, isWord, itemList, itemsOf } from "./items.js";
import type { Items } from "./items.js";

const stages = ["development", "staging", "production"];
const containerOf = (text: string) => {
  const id = Math.trunc(Number(text));
  if (Number.isNaN(id)) {
    throw new TypeError(
      `The ID sync container ID "${text}" is not a valid integer.`
    );
  }
  return id;
};
/** Drop services that are not switched on, and the switches themselves. */
const tidyServices = (overrides: Items) => {
  for (const [name, service] of Object.entries(overrides)) {
    if (isItems(service) && "enabled" in service) {
      const { enabled } = service;
      if (enabled === true) {
        delete service.enabled;
      } else if (enabled === "" || enabled === null || enabled === undefined) {
        Reflect.deleteProperty(overrides, name);
      }
    }
  }
};

/** Choose the datastream overrides for a stage and put them in Adobe's form. */
export const configOverrides = (settings: Items, stage: string) => {
  const { edgeConfigOverrides } = settings;
  if (!isItems(edgeConfigOverrides)) {
    return;
  }
  const own = edgeConfigOverrides[stage];
  if (!own && stages.some((name) => edgeConfigOverrides[name])) {
    return;
  }
  const overrides = itemsOf(copyItem(own || edgeConfigOverrides));
  if (!Object.keys(overrides).length || overrides.enabled === false) {
    return;
  }
  delete overrides.enabled;
  tidyServices(overrides);
  const {
    com_adobe_analytics: analytics,
    com_adobe_experience_platform: platform,
    com_adobe_identity: identity,
  } = overrides;
  for (const service of Object.values(itemsOf(platform))) {
    if (isItems(service) && service.enabled === true) {
      delete service.enabled;
    }
  }
  if (isItems(analytics) && itemList(analytics.reportSuites).length) {
    analytics.reportSuites = itemList(analytics.reportSuites)
      .flatMap((suite) => String(suite).split(","))
      .map((suite) => suite.trim())
      .filter(Boolean);
  }
  if (isItems(identity) && isWord(identity.idSyncContainerId)) {
    const text = identity.idSyncContainerId.trim();
    if (text) {
      identity.idSyncContainerId = containerOf(text);
    } else {
      delete identity.idSyncContainerId;
    }
  }
  return overrides;
};
