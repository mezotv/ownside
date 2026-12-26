import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { writeStorage } from "@ownside/core/storage";

import type { Fields } from "./types.js";

const cookieNames = [
  "_epik",
  "_epiko",
  "_epik_fast",
  "_derived_epik",
  "_pin_unauth",
  "_nccapi_url",
  "_pin_aem",
];
const invalid = /[;\r\n]/u;
const write = (name: string, value: string) => {
  if (invalid.test(value)) {
    return;
  }
  const domain = location.hostname.replace(/^www\./u, "");
  writeCookie(name, value, `domain=.${domain}; path=/; max-age=31536000`);
};

export const clearStorage = () => {
  for (const key of cookieNames) {
    // A page on a parent domain may have stored the cookie.
    for (const domain of ["", ...cookieDomains(location.hostname)]) {
      const scope = domain ? `domain=.${domain}; ` : "";
      writeCookie(key, "", `${scope}path=/; max-age=0`);
    }
  }
  for (const key of [
    "_epik_ls",
    "_derived_epik_ls",
    "_pin_unauth_ls",
    "_pin_aem_ls",
    "_pin_a6_ls",
  ]) {
    writeStorage("localStorage", key, null);
  }
  writeStorage("sessionStorage", "is_eu", null);
};

/** Store the IDs of a reply and return the usable ones. */
export const storeIds = (ids: Record<string, string | undefined>) => {
  const fields: Fields = {};
  for (const [key, value] of Object.entries(ids)) {
    if (value && value !== "empty" && !invalid.test(value)) {
      fields[key] = value;
      write(`_${key}`, value);
    }
  }
  return fields;
};

export const attribution = (isEU: boolean) => {
  writeStorage("sessionStorage", "is_eu", String(isEU));
  const fields: Fields = {};
  try {
    const query = new URLSearchParams(location.search);
    const cookies = new Map(cookieEntries());
    for (const key of ["epik", "epiko", "pin_unauth", "derived_epik"]) {
      const click = key === "epik" || key === "epiko";
      const value =
        (click && query.get(key)) ||
        cookies.get(`_${key}`) ||
        (key === "epik" && cookies.get("_epik_fast"));
      if (value && value !== "empty" && !invalid.test(value)) {
        fields[key] = value;
        if (click) {
          write(`_${key}`, value);
        }
      }
    }
  } catch {
    /* Unavailable first-party storage must not block conversion delivery. */
  }
  return fields;
};
