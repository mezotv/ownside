import type { JsonObject } from "./json.js";
import { isObject, parseObject } from "./json.js";
import type { PixelStore } from "./storage.js";

const prefix = "v_x_f_";
const known = ["hspt", "drft"];

/** Vector's support team turns on trial features with a link. The choice is saved. */
export const readExperiments = (store: PixelStore) => {
  const query = new URLSearchParams(location.search);
  if (query.get(`${prefix}all`) === "true") {
    return new Set(known);
  }
  const selected: JsonObject = {};
  for (const [name, value] of query) {
    if (name.startsWith(prefix)) {
      selected[name.slice(prefix.length)] = value;
    }
  }
  if (!Object.keys(selected).length) {
    return new Set<string>();
  }
  const active = {
    ...parseObject(store.read("experimental_features")),
    ...selected,
  };
  store.write("experimental_features", JSON.stringify(active));
  return new Set(known.filter((name) => active[name] === "true"));
};

export const savedExperiment = (store: PixelStore, name: string) =>
  parseObject(store.read("experimental_features"))[name] === "true";

interface DriftApi {
  identify?: (id: string, traits?: JsonObject) => void;
}
export interface DriftHost extends Window {
  drift?: DriftApi;
}

/** Report the email that a site gives to Drift chat. */
export const observeDrift = (
  signal: AbortSignal,
  host: DriftHost,
  handle: (traits: JsonObject) => void
) => {
  const { drift } = host;
  const original = drift?.identify;
  if (!drift || !original) {
    return;
  }
  const identify = (id: string, traits?: JsonObject) => {
    if (isObject(traits) && traits.email) {
      handle(traits);
    }
    original.call(drift, id, traits);
  };
  drift.identify = identify;
  signal.addEventListener(
    "abort",
    () => {
      if (drift.identify === identify) {
        drift.identify = original;
      }
    },
    { once: true }
  );
};
