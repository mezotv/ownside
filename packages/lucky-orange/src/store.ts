import { readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export const names = {
  history: "lo_uTurnPageHistory",
  messenger: "lo-messenger",
  optOut: "lo-opt-out",
  referral: "lo-referral",
  session: "lo-session",
  tab: "lo_tabId",
  uid: "lo-uid",
  visitor: "lo-visitor",
  visits: "lo-visits",
} as const;

type Area = Parameters<typeof readStorage>[0];

export const readRecord = (area: Area, key: string) =>
  parseFields(readStorage(area, key));
export const readJson = (area: Area, key: string) =>
  parseValue(readStorage(area, key));
export const writeJson = (area: Area, key: string, value: Value) =>
  writeStorage(area, key, value === undefined ? null : JSON.stringify(value));

const past = "expires=Thu, 01 Jan 1970 00:00:00 GMT";
const lifetimeYears = 2;

/** Cookies on the widest domain that the browser accepts. */
export const createCookies = () => {
  const secure = location.protocol === "https:";
  const safety = `samesite=strict${secure ? ";secure" : ""}`;
  let root: string | undefined;
  const findRoot = () => {
    const labels = document.domain.split(".");
    const probe = `lo-domain-check-${Date.now()}`;
    let { domain } = document;
    for (let count = 2; count <= labels.length; count += 1) {
      domain = labels.slice(-count).join(".");
      writeCookie(probe, probe, `domain=${domain};${safety}`);
      if (readCookie(probe) === probe) {
        break;
      }
    }
    writeCookie(probe, "", `${past};domain=${domain};${safety}`);
    return domain;
  };
  const domain = () => {
    root ??= findRoot();
    return root;
  };
  return {
    domain,
    read: (name: string) => readCookie(name),
    remove(name: string) {
      writeCookie(name, "a", `domain=${domain()};${past};path=/`);
    },
    /** Remove a cookie that an older version of the tag left on this host only. */
    removeHostOnly(name: string) {
      writeCookie(name, "a", `${past};path=/`);
    },
    write(name: string, value: string) {
      const end = new Date();
      end.setFullYear(end.getFullYear() + lifetimeYears);
      writeCookie(
        name,
        encodeURIComponent(value),
        `domain=${domain()};${safety};expires=${end.toUTCString()};path=/`
      );
    },
  };
};
export type Cookies = ReturnType<typeof createCookies>;

/** A record in localStorage whose fields change one at a time. */
export const createRecord = (key: string) => {
  const read = (): Fields => readRecord("localStorage", key) ?? {};
  return {
    exists: () => readRecord("localStorage", key) !== undefined,
    get: (name: string) => read()[name],
    remove: () => writeStorage("localStorage", key, null),
    reset: () => writeJson("localStorage", key, {}),
    set: (name: string, value: Value) =>
      writeJson("localStorage", key, { ...read(), [name]: value }),
  };
};
