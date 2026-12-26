import { writeStorage } from "@ownside/core/storage";

type Area = Parameters<typeof writeStorage>[0];
const areas: Area[] = ["localStorage", "sessionStorage"];

/** The names of this package and of Ada's own script. */
const names =
  /^ada(?::consent$|:.+:(?:read|session)$|-embed[-_]|-functional-storage$|-messaging-sdk-rollout:|-rollout-|_embed_|_proactive_)/u;

const keysOf = (area: Area) => {
  try {
    return Object.keys(globalThis[area]);
  } catch {
    // The browser blocks the storage, so there is nothing in it.
    return [];
  }
};

/** Delete everything the chat keeps in the browser, also from earlier visits. */
export const forgetStored = () => {
  for (const area of areas) {
    for (const key of keysOf(area).filter((name) => names.test(name))) {
      writeStorage(area, key, null);
    }
  }
};
