import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { writeStorage } from "@ownside/core/storage";

import { previousKey } from "./page-changes.js";

const owned = /^(?:_hp5_[a-z_]+|_hp2_(?:id|ses_props|props))\.(?<envId>.+)$/u;

const keysOf = (area: "localStorage" | "sessionStorage") => {
  try {
    return Object.keys(globalThis[area]);
  } catch {
    // The browser refuses storage, so nothing is stored.
    return [];
  }
};

/** Expire a cookie for this host and for every domain above it. */
const deleteCookie = (name: string) => {
  const isSecure = location.protocol === "https:";
  for (const domain of [undefined, ...cookieDomains(location.hostname)]) {
    const attributes = [
      `expires=${new Date(0).toUTCString()}`,
      "path=/",
      `SameSite=${isSecure ? "None" : "Lax"}`,
      ...(domain ? [`domain=.${domain}`] : []),
      ...(isSecure ? ["secure"] : []),
    ];
    writeCookie(name, "", attributes.join("; "));
  }
};

/**
 * Delete what Heap keeps in this browser. It needs no running client. Without an
 * environment ID it covers every environment.
 */
export const forgetStored = (envId?: string) => {
  const isOwned = (key: string) => {
    const found = owned.exec(key)?.groups?.envId;
    return found !== undefined && (!envId || found === envId);
  };
  for (const name of new Set(cookieEntries().map(([key]) => key))) {
    if (isOwned(name)) {
      deleteCookie(name);
    }
  }
  for (const area of ["localStorage", "sessionStorage"] as const) {
    for (const key of keysOf(area).filter(isOwned)) {
      writeStorage(area, key, null);
    }
  }
  writeStorage("sessionStorage", previousKey, null);
};
