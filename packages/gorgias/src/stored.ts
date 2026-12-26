import { writeStorage } from "@ownside/core/storage";

import { forgetDatabase } from "./convert-database.js";
import { inputLater } from "./offers.js";
import { prefix } from "./storage.js";

type Area = Parameters<typeof writeStorage>[0];
const areas: Area[] = ["localStorage", "sessionStorage"];

const keysOf = (area: Area) => {
  try {
    return Object.keys(globalThis[area]);
  } catch {
    // The browser blocks the storage, so there is nothing in it.
    return [];
  }
};

/**
 * Delete everything the chat keeps in the browser, also from earlier visits. The
 * returned promise settles once the database is empty too.
 */
export const forgetStored = () => {
  for (const area of areas) {
    for (const key of keysOf(area)) {
      if (key.startsWith(prefix) || key === inputLater) {
        writeStorage(area, key, null);
      }
    }
  }
  return forgetDatabase();
};
