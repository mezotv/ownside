import { fieldsOf, isFields, isNumber, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Storage keys for profile updates that wait until the visitor is identified. */
export const queueKeys = {
  $add: "__mpa",
  $append: "__mpap",
  $remove: "__mpr",
  $set: "__mps",
  $set_once: "__mpso",
  $union: "__mpu",
  $unset: "__mpus",
} as const;
export type Operation = keyof typeof queueKeys;
const operations: Operation[] = [
  "$set",
  "$set_once",
  "$unset",
  "$add",
  "$append",
  "$remove",
  "$union",
];
export const operationOf = (update: Fields) =>
  operations.find((name) => name in update);

const recordAt = (props: Fields, operation: Operation) => {
  const key = queueKeys[operation];
  const current = props[key];
  if (isFields(current)) {
    return current;
  }
  const created: Fields = {};
  props[key] = created;
  return created;
};
const listAt = (props: Fields, operation: "$append" | "$remove") => {
  const key = queueKeys[operation];
  const current = props[key];
  if (Array.isArray(current)) {
    return current;
  }
  const created: Value[] = [];
  props[key] = created;
  return created;
};

/** Forget queued changes. Items of the list operations go only when the value is the same. */
export const dropQueued = (
  props: Fields,
  operation: Operation,
  changes: Fields
) => {
  const queued = props[queueKeys[operation]];
  for (const [key, value] of Object.entries(changes)) {
    if (Array.isArray(queued)) {
      for (const item of queued) {
        if (isFields(item) && item[key] === value) {
          Reflect.deleteProperty(item, key);
        }
      }
    } else if (isFields(queued)) {
      Reflect.deleteProperty(queued, key);
    }
  }
};
const add = (left: Value, right: Value) =>
  isNumber(left) && isNumber(right)
    ? left + right
    : `${String(left)}${String(right)}`;

/** Combine a profile update with the ones that already wait. */
export const queueUpdate = (
  props: Fields,
  operation: Operation,
  update: Fields
) => {
  const set = recordAt(props, "$set");
  const once = recordAt(props, "$set_once");
  const unset = recordAt(props, "$unset");
  const sums = recordAt(props, "$add");
  const unions = recordAt(props, "$union");
  const removals = listAt(props, "$remove");
  const additions = listAt(props, "$append");
  const changes = fieldsOf(update[operation]);
  switch (operation) {
    case "$set": {
      Object.assign(set, changes);
      dropQueued(props, "$add", changes);
      dropQueued(props, "$union", changes);
      dropQueued(props, "$unset", changes);
      break;
    }
    case "$set_once": {
      for (const [key, value] of Object.entries(changes)) {
        if (!(key in once)) {
          once[key] = value;
        }
      }
      dropQueued(props, "$unset", changes);
      break;
    }
    case "$unset": {
      for (const name of listOf(update.$unset)) {
        const key = String(name);
        const records = [set, once, sums, unions, ...additions.map(fieldsOf)];
        for (const record of records) {
          Reflect.deleteProperty(record, key);
        }
        unset[key] = true;
      }
      break;
    }
    case "$add": {
      for (const [key, value] of Object.entries(changes)) {
        const target = key in set ? set : sums;
        target[key] = add(target[key] ?? 0, value);
      }
      dropQueued(props, "$unset", changes);
      break;
    }
    case "$union": {
      for (const [key, value] of Object.entries(changes)) {
        const known = listOf(unions[key]);
        unions[key] = known;
        for (const item of listOf(value)) {
          if (!known.includes(item)) {
            known.push(item);
          }
        }
      }
      dropQueued(props, "$unset", changes);
      break;
    }
    case "$remove": {
      removals.push(changes);
      dropQueued(props, "$append", changes);
      break;
    }
    default: {
      additions.push(changes);
      dropQueued(props, "$unset", changes);
    }
  }
};
