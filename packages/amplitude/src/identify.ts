import {
  fieldsOf,
  isDate,
  isFields,
  isFlag,
  isNumber,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export const IdentifyOperation = Object.freeze({
  ADD: "$add",
  APPEND: "$append",
  CLEAR_ALL: "$clearAll",
  POSTINSERT: "$postInsert",
  PREINSERT: "$preInsert",
  PREPEND: "$prepend",
  REMOVE: "$remove",
  SET: "$set",
  SET_ONCE: "$setOnce",
  UNSET: "$unset",
});
type Operation = (typeof IdentifyOperation)[keyof typeof IdentifyOperation];
const placeholder = "-";
const maximumKeys = 1000;

const isRecord = (value: Value): value is Fields | Date =>
  isFields(value) || isDate(value);

const isValidProperty = (value: Value): boolean => {
  if (Array.isArray(value)) {
    return value.every(
      (item) =>
        isNumber(item) ||
        isText(item) ||
        (isRecord(item) && isValidProperty(item))
    );
  }
  if (isRecord(value)) {
    const items = Object.values(value);
    return items.length <= maximumKeys && items.every(isValidProperty);
  }
  return isNumber(value) || isText(value) || isFlag(value);
};
/** Whether Amplitude accepts a record: known types, no nested lists, at most 1000 keys. */
export const isValidRecord = (value: Fields) => isValidProperty(value);

/** Changes to the properties of a user or a group. Each property can change once. */
export class Identify {
  #properties: Fields = {};
  readonly #used = new Set<string>();

  getUserProperties(): Fields {
    return { ...this.#properties };
  }
  set(property: string, value: Value) {
    return this.#change(IdentifyOperation.SET, property, value);
  }
  setOnce(property: string, value: Value) {
    return this.#change(IdentifyOperation.SET_ONCE, property, value);
  }
  append(property: string, value: Value) {
    return this.#change(IdentifyOperation.APPEND, property, value);
  }
  prepend(property: string, value: Value) {
    return this.#change(IdentifyOperation.PREPEND, property, value);
  }
  postInsert(property: string, value: Value) {
    return this.#change(IdentifyOperation.POSTINSERT, property, value);
  }
  preInsert(property: string, value: Value) {
    return this.#change(IdentifyOperation.PREINSERT, property, value);
  }
  remove(property: string, value: Value) {
    return this.#change(IdentifyOperation.REMOVE, property, value);
  }
  add(property: string, value: number) {
    return this.#change(IdentifyOperation.ADD, property, value);
  }
  unset(property: string) {
    return this.#change(IdentifyOperation.UNSET, property, placeholder);
  }
  clearAll() {
    this.#properties = { [IdentifyOperation.CLEAR_ALL]: placeholder };
    return this;
  }

  #accepts(operation: Operation, property: string, value: Value) {
    if (
      IdentifyOperation.CLEAR_ALL in this.#properties ||
      this.#used.has(property)
    ) {
      return false;
    }
    switch (operation) {
      case IdentifyOperation.ADD: {
        return isNumber(value);
      }
      case IdentifyOperation.REMOVE:
      case IdentifyOperation.UNSET: {
        return true;
      }
      default: {
        return isText(property) && isValidProperty(value);
      }
    }
  }
  #change(operation: Operation, property: string, value: Value) {
    if (this.#accepts(operation, property, value)) {
      const current = this.#properties[operation];
      this.#properties[operation] = {
        ...fieldsOf(current),
        [property]: value,
      };
      this.#used.add(property);
    }
    return this;
  }
}

/** Apply `$set`, `$unset` and `$clearAll` to known properties. The other operations depend on the server. */
export const applyOperations = (known: Fields, changes: Fields): Fields => {
  const operations: string[] = Object.values(IdentifyOperation);
  const plain = Object.fromEntries(
    Object.entries(changes).filter(([key]) => !operations.includes(key))
  );
  const start = IdentifyOperation.CLEAR_ALL in changes ? {} : known;
  const removed = changes[IdentifyOperation.UNSET];
  const kept = Object.entries(start).filter(
    ([key]) => !(isFields(removed) && key in removed)
  );
  const added = changes[IdentifyOperation.SET];
  return {
    ...Object.fromEntries(kept),
    ...fieldsOf(added),
    ...plain,
  };
};
