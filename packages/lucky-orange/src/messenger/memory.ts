import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { createRecord, names } from "../store.js";

/** What the messenger remembers between pages, under the name of the original. */
export const createMemory = () => {
  const record = createRecord(names.messenger);
  return {
    get: (name: string) => record.get(name),
    getIn: (group: string, name: string) => fieldsOf(record.get(group))[name],
    set: (name: string, value: Value) => record.set(name, value),
    setIn(group: string, name: string, value: Value) {
      record.set(group, { ...fieldsOf(record.get(group)), [name]: value });
    },
  };
};
export type Memory = ReturnType<typeof createMemory>;
