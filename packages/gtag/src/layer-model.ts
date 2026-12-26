import type { GtagParameters, GtagValue } from "./values.js";

const isRecord = (value: GtagValue): value is GtagParameters =>
  Object.prototype.toString.call(value) === "[object Object]";
const isList = (value: GtagValue): value is GtagValue[] => Array.isArray(value);

/** Lists and records take new members. Everything else replaces what was there. */
const merge = (known: GtagValue, added: GtagValue): GtagValue => {
  if (isList(added)) {
    const list = isList(known) ? [...known] : [];
    for (const [index, item] of added.entries()) {
      list[index] = merge(list[index], item);
    }
    return list;
  }
  if (!isRecord(added)) {
    return added;
  }
  const record = isRecord(known) ? { ...known } : {};
  for (const [name, item] of Object.entries(added)) {
    // Writing this name would replace the prototype of the record.
    if (name !== "__proto__") {
      record[name] = merge(record[name], item);
    }
  }
  return record;
};
const expand = (path: string, value: GtagValue): GtagValue => {
  let result = value;
  for (const name of path.split(".").toReversed()) {
    result = Object.fromEntries([[name, result]]);
  }
  return result;
};

/** What the messages of a data layer add up to. Members are read by their path. */
export const layerModel = () => {
  let values: GtagValue = {};
  return {
    get(path: string): GtagValue {
      let current = values;
      for (const name of path.split(".")) {
        if (isList(current)) {
          current = current[Number(name)];
        } else if (isRecord(current)) {
          current = current[name];
        } else {
          return undefined;
        }
      }
      return current;
    },
    reset() {
      values = {};
    },
    set(path: string, value: GtagValue) {
      values = merge(values, expand(path, value));
    },
  };
};
