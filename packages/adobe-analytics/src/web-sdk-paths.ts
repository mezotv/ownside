import { isItems, isList } from "./items.js";
import type { Item, Items } from "./items.js";

/** Merge records into a new one. Lists and other values are replaced. */
export const mergeDeep = (target: Items, source: Items): Items => {
  const result: Items = { ...target };
  for (const [name, value] of Object.entries(source)) {
    const known = result[name];
    result[name] = isItems(value)
      ? mergeDeep(isItems(known) ? known : {}, value)
      : value;
  }
  return result;
};

const without = (parent: Item, [name = "", ...rest]: string[]): Item => {
  if (/^-?\d+$/u.test(name)) {
    const list = isList(parent) ? parent : [];
    const given = Number(name);
    const index = given < 0 ? Math.max(0, list.length + given) : given;
    return rest.length
      ? Object.assign([...list], { [index]: without(list[index], rest) })
      : list.filter((_, position) => position !== index);
  }
  const { [name]: known, ...others } = isItems(parent) ? parent : {};
  return rest.length ? { ...others, [name]: without(known, rest) } : others;
};
/** Copy a record without the member at a path such as "web.links.0". */
export const deletePath = (value: Items, path: string): Items => {
  const names = path.split(".").filter(Boolean);
  // SAFETY: Removing a member of a record gives a record.
  return names.length ? (without(value, names) as Items) : {};
};
