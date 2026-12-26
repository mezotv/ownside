import { copyValue, isFields, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Provider } from "./providers.js";

const name = "wisepops_props";

const remove = (target: Fields, key: string) =>
  Reflect.deleteProperty(target, key);
/** Merge records. Null removes a property, and so does an emptied record. */
export const mergeProperties = (target: Fields, source: Fields): Fields => {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (value === null) {
      remove(target, key);
    } else if (isFields(value)) {
      const merged = mergeProperties(isFields(current) ? current : {}, value);
      if (Object.keys(merged).length) {
        target[key] = merged;
      } else {
        remove(target, key);
      }
    } else {
      target[key] = value;
    }
  }
  return target;
};
/** Join the keys of nested records with dots. */
export const flatten = (source: Fields, prefix = ""): Fields =>
  Object.fromEntries(
    Object.entries(source).flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return isFields(value)
        ? Object.entries(flatten(value, path))
        : [[path, value]];
    })
  );

/** Properties that the page sets for targeting and for the text of campaigns. */
export const createProperties = (initial: Provider, logger: Logger) => {
  let provider = initial;
  let persistent: Fields = parseFields(provider.get(name)) ?? {};
  let temporary: Fields = {};
  const save = () => {
    const [first] = Object.keys(persistent);
    if (first === undefined) {
      provider.remove(name);
      return;
    }
    try {
      provider.set(name, JSON.stringify(persistent), false);
    } catch {
      logger.log("error", `Property "${first}" was removed to save space`);
      remove(persistent, first);
      save();
    }
  };
  return {
    all: () => mergeProperties(copyValue(persistent), copyValue(temporary)),
    data: () => ({ persistent, temporary }),
    save,
    /** Keep properties for this page only, or merge or replace the saved ones. */
    set(values: Fields, mode: "merge" | "replace" | "temporary") {
      if (mode === "temporary") {
        temporary = mergeProperties(temporary, values);
        return;
      }
      persistent =
        mode === "replace" ? values : mergeProperties(persistent, values);
      save();
    },
    use(next: Provider) {
      provider.remove(name);
      provider = next;
      save();
    },
  };
};
export type Properties = ReturnType<typeof createProperties>;
