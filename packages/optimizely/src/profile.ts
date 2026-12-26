import { compact, isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Runtime } from "./runtime.js";

export const readPath = (record: Fields, path: string[]) => {
  let value: Value = record;
  for (const key of path) {
    if (!isFields(value) || !Object.hasOwn(value, key)) {
      return;
    }
    value = value[key];
  }
  return value;
};
const parentOf = (record: Fields, path: string[]) => {
  let parent = record;
  for (const key of path.slice(0, -1)) {
    const next = parent[key];
    const child: Fields = isFields(next) ? next : {};
    parent[key] = child;
    parent = child;
  }
  return parent;
};

/** Set a value in the visitor profile, with the time when the page changed it. */
export const setAttribute = (
  { save, visitor }: Runtime,
  path: string[],
  value: Value,
  lastModified?: number
) => {
  const name = path.at(-1) ?? "";
  parentOf(visitor.profile, path)[name] = value;
  const parent = parentOf(visitor.metadata, path);
  const current = parent[name];
  parent[name] = {
    ...(isFields(current) ? current : undefined),
    ...compact({ lastModified }),
  };
  save("profile");
};
