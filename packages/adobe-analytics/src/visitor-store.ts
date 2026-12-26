import { cookieDomains, writeCookie } from "@ownside/core/cookies";

import type { VisitorConfig } from "./visitor-types.js";

export const visitorVersion = "5.5.0";
const identifier = /^[\da-f-]+$/iu;
export const isIdentifier = (value: string) => identifier.test(value);
const versionMark = /vVersion\|(?<version>(?:\d+\.)*(?:\*|\d+))(?=$|\|)/u;
const serverCookie = "s_ecid";
const twoYears = 2;

export const hashText = (text: string) => {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-math-trunc -- The digest wraps at 32 bits.
    hash = (hash * 31 + (text.codePointAt(index) ?? 0)) | 0;
  }
  return hash;
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
};
interface CookieOptions {
  domain?: string | undefined;
  expires?: Date | undefined;
  sameSite?: string | undefined;
  secure?: boolean | undefined;
}
export const readIdCookie = (name: string) => {
  const start = `${encodeURIComponent(name)}=`;
  const pair = document.cookie
    .split("; ")
    .find((item) => item.startsWith(start));
  return decode(pair?.slice(start.length) ?? "");
};
export const writeIdCookie = (
  name: string,
  value: string,
  { domain, expires, sameSite, secure }: CookieOptions
) => {
  const attributes = [
    "path=/",
    expires && `expires=${expires.toUTCString()}`,
    domain && `domain=${domain}`,
    sameSite && `SameSite=${sameSite}`,
    secure && "Secure",
  ]
    .filter(Boolean)
    .join("; ");
  writeCookie(encodeURIComponent(name), encodeURIComponent(value), attributes);
  return readIdCookie(name) === value;
};

/** Find the widest domain on which the browser accepts a cookie. */
export const widestDomain = (hostname = location.hostname) => {
  const probe = "TEST_AMCV_COOKIE_WRITE";
  return (
    cookieDomains(hostname).find((domain) => {
      const worked = writeIdCookie(probe, "cookie", { domain });
      if (worked) {
        writeIdCookie(probe, "", { domain, expires: new Date(1000) });
      }
      return worked;
    }) ?? ""
  );
};

export const compareVersions = (left: string, right: string) => {
  const first = left.split(".").map(Number);
  const second = right.split(".").map(Number);
  for (
    let index = 0;
    index < Math.max(first.length, second.length);
    index += 1
  ) {
    const difference = (first[index] ?? 0) - (second[index] ?? 0);
    if (difference) {
      return difference;
    }
  }
  return 0;
};

const seconds = () => Date.now() / 1000;
interface Field {
  /** A time in seconds, followed by "s" when a new session ends it sooner. */
  expire?: string;
  expired?: boolean;
  numeric?: boolean;
  value?: string;
}

/** The fields of the `AMCV_` cookie. */
export const createVisitorStore = (
  config: VisitorConfig,
  organization: string
) => {
  const cookieName = `AMCV_${organization}`;
  const sessionName = `AMCVS_${organization}`;
  const fields = new Map<string, Field>();
  let loaded = false;
  let changedByAddress = false;
  let allowed: boolean | undefined;
  const domain =
    config.cookieDomain || (config.useLocalStorage ? "" : widestDomain());

  const lifetime = String(config.cookieLifetime ?? "").toUpperCase();
  const area = (name: string) =>
    name === sessionName ? sessionStorage : localStorage;
  const attributes = () => {
    const encrypted = location.protocol === "https:";
    const site = config.sameSiteCookie?.toLowerCase();
    const known = new Map([
      ["lax", "Lax"],
      ["none", "None"],
      ["strict", "Strict"],
    ]);
    return {
      domain,
      sameSite: encrypted && site ? (known.get(site) ?? "Lax") : undefined,
      secure: encrypted && Boolean(config.secureCookie),
    };
  };
  const read = (name: string) => {
    if (!config.useLocalStorage) {
      return readIdCookie(name);
    }
    try {
      return area(name).getItem(name) ?? "";
    } catch {
      return "";
    }
  };
  const expiry = (value: string) => {
    if (lifetime === "SESSION") {
      return;
    }
    const chosen = value ? Math.trunc(Number(lifetime || "0")) : -60;
    if (chosen) {
      return new Date(Date.now() + chosen * 1000);
    }
    const date = new Date();
    date.setFullYear(date.getFullYear() + twoYears);
    return date;
  };
  const write = (name: string, value: string, persistent = true) => {
    if (config.useLocalStorage) {
      try {
        area(name).setItem(name, value);
        return true;
      } catch {
        return false;
      }
    }
    return (
      lifetime !== "NONE" &&
      writeIdCookie(name, value, {
        ...attributes(),
        expires: persistent ? expiry(value) : undefined,
      })
    );
  };
  const remove = (name: string) => {
    if (config.useLocalStorage) {
      area(name).removeItem(name);
      return;
    }
    writeIdCookie(name, "", { ...attributes(), expires: new Date(1000) });
  };

  const digest = hashText(
    [
      visitorVersion,
      config.audienceManagerServer ?? "dpm.demdex.net",
      config.audienceManagerServerSecure,
    ]
      .filter(Boolean)
      .join("|")
  );
  const field = (name: string) => {
    const existing = fields.get(name) ?? {};
    fields.set(name, existing);
    return existing;
  };
  const tracks = Boolean(config.trackingServer || config.trackingServerSecure);
  /** The analytics server may have written its own ID as `[CS]v1|...[CE]`. */
  const readServerId = () => {
    const [mark = "", id = ""] = read("s_vi").split("|");
    const [clean = ""] = id.split("[");
    if (mark.includes("v1") && isIdentifier(clean)) {
      field("MCAID").value = clean;
    }
  };
  const parse = (text: string) => {
    const parts = text.split("|");
    let outdated = false;
    if (/^[\d-]+$/u.test(parts[0] ?? "")) {
      outdated = Number(parts.shift()) !== digest;
    }
    for (let index = 0; index + 1 < parts.length; index += 2) {
      const [name = "", mark = ""] = (parts[index] ?? "").split("-");
      const stored = parts[index + 1] ?? "";
      const session = mark.indexOf("s") > 0;
      const until = Number(mark.replace("s", "")) || 0;
      const value = outdated && name === "MCCIDH" ? "" : stored;
      if (!name || !value) {
        continue;
      }
      const entry = field(name);
      entry.value = value;
      if (until > 0) {
        const limit = outdated ? seconds() - 60 : until;
        entry.expire = `${limit}${session ? "s" : ""}`;
        if (limit <= seconds() || (session && !read(sessionName))) {
          entry.expired = true;
        }
      }
    }
  };
  const load = () => {
    if (loaded) {
      return;
    }
    loaded = true;
    const text =
      read(cookieName) ||
      (changedByAddress || config.discardTrackingServerECID
        ? ""
        : read(serverCookie));
    if (text && text !== "T") {
      parse(text);
    }
    if (!fields.get("MCAID")?.value && tracks) {
      readServerId();
    }
  };
  const save = () => {
    const parts: (number | string)[] = [digest];
    for (const [name, { expire, value }] of fields) {
      if (value && name !== "vVersion") {
        parts.push(expire ? `${name}-${expire}` : name, value);
      }
    }
    write(cookieName, [...parts, "vVersion", visitorVersion].join("|"));
  };

  return {
    cookieName,
    domain,
    /** Let a field end after some seconds. A negative number ends it now. */
    expire(name: string, after: number, session = false) {
      const entry = field(name);
      entry.expire = `${Math.floor(seconds() + after)}${session ? "s" : ""}`;
      entry.expired = after < 0;
      if (session && !read(sessionName)) {
        write(sessionName, "1", false);
      }
    },
    expired: (name: string) => Boolean(fields.get(name)?.expired),
    get: (name: string, evenExpired = false) => {
      const entry = fields.get(name);
      return entry?.expired && !evenExpired ? undefined : entry?.value;
    },
    /** Check once whether the browser stores the cookie. */
    isAllowed() {
      if (allowed === undefined) {
        allowed = Boolean(read(cookieName)) || write(cookieName, "T");
        if (read(cookieName) === "T") {
          remove(cookieName);
        }
      }
      return allowed;
    },
    /** Whether this page stored a number. The cookie only holds text. */
    isNumeric: (name: string) => Boolean(fields.get(name)?.numeric),
    load,
    /** The page address named the visitor, so the server's cookie is ignored. */
    preferAddress() {
      changedByAddress = true;
    },
    read,
    resetBefore(version: string) {
      const stored = versionMark.exec(read(cookieName))?.groups?.version;
      if (!stored || compareVersions(stored, version) < 0) {
        remove(cookieName);
      }
    },
    sessionName,
    set(name: string, value: number | string) {
      const entry = field(name);
      if (entry.value === undefined) {
        // The cookie lists its fields in the order of their first value.
        fields.delete(name);
        fields.set(name, entry);
      }
      entry.numeric = value === Number(value);
      entry.value = String(value);
      save();
    },
  };
};
export type VisitorStore = ReturnType<typeof createVisitorStore>;
