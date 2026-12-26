import { readStorage, writeStorage } from "@ownside/core/storage";

const prefix = "optimizely_data$$";
const shared = ["pending_events", "relayed_events"];
const personal = [
  "events",
  "event_queue",
  "layer_map",
  "layer_states",
  "session_state",
  "visitor_profile",
  "variation_map",
  "tracker_optimizely",
  "contextual_mab",
  "odp_segments",
] as const;
export type StorageName = (typeof personal)[number];

const names = () => {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
};
/** Optimizely's entries in local storage, without the common prefix. */
export const localData = {
  all: names,
  keys: () =>
    names()
      .filter((key) => key.includes("optimizely_data"))
      .map((key) => key.replace(prefix, "")),
  read: (key: string) => readStorage("localStorage", prefix + key),
  remove: (key: string) => writeStorage("localStorage", prefix + key, null),
  write: (key: string, value: string) =>
    writeStorage("localStorage", prefix + key, value),
};

const headOf = (key: string) => key.split("$$")[0] ?? "";
/** Keys of other origins start with `https://origin_visitor`. */
export const isForeign = (key: string) => headOf(key).indexOf("://") > 0;
export const originOf = (key: string) => headOf(key).split("_")[0] ?? "";

export const categoryOf = (key: string) => {
  const last = key.split("$$").pop() ?? "";
  const name = last.includes("://") ? last.slice(last.indexOf("_") + 1) : last;
  return [...shared, ...personal].find((item) => item === name) ?? null;
};
export const personalName = (key: string) =>
  personal.find((name) => name === categoryOf(key));
/** The visitor that owns an entry, or null when all visitors share it. */
export const ownerOf = (key: string) => {
  const category = categoryOf(key);
  if (category && shared.includes(category)) {
    return null;
  }
  const head = headOf(key);
  return head.slice(head.indexOf("_") + 1);
};
