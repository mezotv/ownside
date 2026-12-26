import { isElement, isList, isRecord, memberOf } from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";

type Branch = LayerRecord | LayerValue[];

const isBranch = (value: LayerValue): value is Branch =>
  isList(value) || (isRecord(value) && !isElement(value));
/** Lists and records take new members. Everything else replaces what was there. */
const merge = (given: Branch, into: Branch) => {
  // SAFETY: Lists and records both keep their members under text keys.
  const target = into as LayerRecord;
  for (const [key, value] of Object.entries(given)) {
    if (key === "__proto__") {
      continue;
    }
    if (isBranch(value)) {
      const known = target[key];
      const fits = isList(value) ? isList(known) : isRecord(known);
      const branch: Branch = isList(value) ? [] : {};
      const next = fits && isBranch(known) ? known : branch;
      target[key] = next;
      merge(value, next);
    } else {
      target[key] = value;
    }
  }
};
const copy = (value: LayerValue): LayerValue => {
  if (!isBranch(value)) {
    return value;
  }
  const result: Branch = isList(value) ? [] : {};
  merge(value, result);
  return result;
};
const expand = (path: string, value: LayerValue): LayerRecord => {
  let result = value;
  for (const key of path.split(".").toReversed()) {
    result = Object.fromEntries([[key, result]]);
  }
  return isRecord(result) ? result : {};
};

const follow = (start: LayerRecord, path: string): LayerValue => {
  let current: LayerValue = start;
  for (const key of path.split(".")) {
    if (current === null) {
      return false;
    }
    if (current === undefined) {
      return undefined;
    }
    current = memberOf(current, key);
  }
  return current;
};

/** What the data layer said about an event when it happened. */
export interface Moment {
  get: (path: string) => LayerValue;
}

/**
 * What the data layer adds up to. Version 1 keeps the last value of every key.
 * Version 2 merges records and lists and reads members by path.
 */
export const createModel = () => {
  let flat = new Map<string, LayerValue>();
  let nested: LayerRecord = {};
  const extend = (key: string, value: LayerValue) =>
    merge(expand(key, value), nested);
  return {
    extend,
    get: (path: string) => follow(nested, path),
    getFlat: (key: string) => flat.get(key),
    /**
     * Keep what describes the current event. Tags that run later still read this,
     * and everything else as it is by then.
     */
    moment(): Moment {
      const kept: LayerRecord = {
        ecommerce: copy(flat.get("ecommerce")),
        event: flat.get("event"),
        eventModel: copy(nested.eventModel),
        gtm: copy(nested.gtm),
      };
      return { get: (path) => follow(kept, path) };
    },
    reset() {
      flat = new Map();
      nested = {};
    },
    set(key: string, value: LayerValue) {
      flat.set(key, value);
      extend(key, value);
    },
  };
};
export type Model = ReturnType<typeof createModel>;
