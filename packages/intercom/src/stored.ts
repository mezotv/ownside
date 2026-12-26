import { writeStorage } from "@ownside/core/storage";

const keysIn = (area: Parameters<typeof writeStorage>[0]) => {
  try {
    return Object.keys(globalThis[area]);
  } catch {
    return [];
  }
};

/** Delete everything that the messenger keeps in the storage of the browser. */
export const clearStored = () => {
  for (const area of ["localStorage", "sessionStorage"] as const) {
    for (const key of keysIn(area)) {
      if (key.startsWith("intercom.")) {
        writeStorage(area, key, null);
      }
    }
  }
};
