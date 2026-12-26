import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export const year = 31_536_000_000;
const day = 86_400_000;
const probe = "__sn_tld_probe";
const expired = "expires=Thu, 01 Jan 1970 00:00:00 GMT";

const accepts = (domain: string) => {
  const scope = `domain=.${domain}; path=/`;
  writeCookie(probe, "1", scope);
  const isAccepted = readCookie(probe) === "1";
  writeCookie(probe, "", `${scope}; ${expired}`);
  return isAccepted;
};
/** The widest domain that may hold a cookie for this page. */
const siteDomain = () => {
  const { hostname } = location;
  const isWhole = /^(?:\d{1,3}\.){3}\d{1,3}$/u.test(hostname);
  return isWhole
    ? hostname
    : (cookieDomains(hostname).find(accepts) ?? hostname);
};

const decode = (text: string): Value => {
  try {
    return JSON.parse(text);
  } catch {
    // Plain text is stored without quotes.
    return text;
  }
};
const keys = (area: "localStorage" | "sessionStorage", prefix: string) => {
  try {
    return Object.keys(globalThis[area]).filter((key) =>
      key.startsWith(prefix)
    );
  } catch {
    return [];
  }
};

export interface Lifetime {
  /** Keep a copy in a cookie. */
  cookie?: boolean;
  /** Milliseconds until the value expires. */
  expires?: number;
}
export interface Store {
  clear: () => void;
  read: (name: string) => Value;
  remove: (name: string) => void;
  write: (name: string, value: Value, lifetime?: Lifetime) => void;
}

/** Values that last for one tab. */
export const tabStore = (prefix: string): Store => ({
  clear() {
    for (const key of keys("sessionStorage", prefix)) {
      writeStorage("sessionStorage", key, null);
    }
  },
  read(name) {
    const text = readStorage("sessionStorage", prefix + name);
    return text === null ? null : decode(text);
  },
  remove: (name) => {
    writeStorage("sessionStorage", prefix + name, null);
  },
  write(name, value) {
    writeStorage(
      "sessionStorage",
      prefix + name,
      isText(value) ? value : JSON.stringify(value)
    );
  },
});

/** Values that outlive the tab, with cookies for some values and as a fallback. */
export const lastingStore = (prefix: string): Store => {
  let domain: string | undefined;
  const scope = () => {
    domain ??= siteDomain();
    return `path=/; domain=${domain}`;
  };
  const removeCookie = (key: string) => {
    if (cookieEntries().some(([name]) => name === key)) {
      writeCookie(key, "", `${scope()}; ${expired}`);
    }
  };
  const store: Store = {
    clear() {
      for (const key of keys("localStorage", prefix)) {
        writeStorage("localStorage", key, null);
      }
      for (const [name] of cookieEntries()) {
        if (name.startsWith(prefix)) {
          writeCookie(name, "", `path=/; ${expired}`);
          removeCookie(name);
        }
      }
    },
    read(name) {
      const key = prefix + name;
      const end = readStorage("localStorage", `${key}_expires`);
      if (end && Date.now() > Number(end)) {
        store.remove(name);
        return null;
      }
      const text = readStorage("localStorage", key) ?? readCookie(key);
      return text === undefined || text === "" ? null : decode(text);
    },
    remove(name) {
      const key = prefix + name;
      writeStorage("localStorage", key, null);
      writeStorage("localStorage", `${key}_expires`, null);
      removeCookie(key);
    },
    write(name, value, { cookie = false, expires } = {}) {
      const key = prefix + name;
      const text = isText(value) ? value : JSON.stringify(value);
      const isStored = writeStorage("localStorage", key, text);
      if (isStored && expires) {
        const end = String(Date.now() + expires);
        writeStorage("localStorage", `${key}_expires`, end);
      }
      if (cookie || !isStored) {
        const end = new Date(Date.now() + (expires ?? day)).toUTCString();
        const secure = location.protocol === "https:" ? "; Secure" : "";
        writeCookie(
          key,
          encodeURIComponent(text),
          `${scope()}; expires=${end}; SameSite=Lax${secure}`
        );
      }
    },
  };
  return store;
};

const recordOf = (value: Value): Fields => (isFields(value) ? value : {});

/** Move what this tab collected into lasting storage once the visitor agrees. */
export const keepTabValues = (tab: Store, lasting: Store) => {
  const device = tab.read("device_id");
  if (device && !lasting.read("device_id")) {
    lasting.write("device_id", device, { cookie: true, expires: year });
  }
  const session = tab.read("session");
  if (session) {
    lasting.write("session", session);
  }
  const traits = tab.read("user_traits");
  if (traits) {
    const merged = {
      ...recordOf(lasting.read("user_traits")),
      ...recordOf(traits),
    };
    lasting.write("user_traits", merged, { expires: year });
  }
  tab.clear();
};
