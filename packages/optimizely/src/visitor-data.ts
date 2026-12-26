import { parseValue } from "@ownside/core/values";

import type { Runtime } from "./runtime.js";
import { localData } from "./storage-keys.js";
import type { StorageName } from "./storage-keys.js";

export const storageKey = (runtime: Runtime, name: StorageName) => {
  const { catalog, visitor } = runtime;
  if (!visitor.id) {
    throw new Error("The visitor ID is not set");
  }
  return [visitor.id, catalog.namespace, name].join("$$");
};
export const readData = (runtime: Runtime, name: StorageName) =>
  parseValue(localData.read(storageKey(runtime, name))) ?? null;
/** Save a value for this origin and for the storage that origins share. */
export const writeData = (
  runtime: Runtime,
  name: StorageName,
  text: string
) => {
  if (runtime.signal.aborted) {
    return;
  }
  const key = storageKey(runtime, name);
  localData.write(key, text);
  runtime.shared.connection?.store(key, text);
};
