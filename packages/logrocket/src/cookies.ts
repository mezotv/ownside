import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const day = 86_400_000;
const nameSafe = /%(?:2[346B]|5E|60|7C)/gu;
const valueSafe = /%(?:2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu;
const encodeWith = (text: string, safe: RegExp) =>
  encodeURIComponent(text).replaceAll(safe, decodeURIComponent);
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const getCookie = (name: string) => {
  const found = cookieEntries().find(([key]) => decode(key) === name);
  return found && decode(found[1]);
};
interface CookieOptions {
  crossSite?: boolean;
  /** Lifetime in days. A negative one removes the cookie. */
  days: number;
  domain?: string | undefined;
}
export const setCookie = (
  name: string,
  value: string,
  { crossSite = false, days, domain }: CookieOptions
) => {
  const expires = new Date(Date.now() + days * day).toUTCString();
  writeCookie(
    encodeWith(name, nameSafe).replaceAll("(", "%28").replaceAll(")", "%29"),
    encodeWith(value, valueSafe),
    [
      "path=/",
      `expires=${expires}`,
      ...(domain ? [`domain=${domain}`] : []),
      `sameSite=${crossSite ? "None; secure" : "Lax"}`,
    ].join("; ")
  );
};
export const removeCookie = (name: string, domain?: string) =>
  setCookie(name, "", { days: -1, domain });

/** Whether a host is a domain or one of its subdomains. */
export const isWithin = (domain: string, hostname: string) => {
  const suffix = domain.startsWith(".") ? domain : `.${domain}`;
  return `.${hostname}`.endsWith(suffix);
};

const probe = "_lr_root_probe_";
/** The widest domain on which this page can set a cookie. */
export const findRootDomain = (hostname: string) => {
  const labels = hostname.split(".");
  if (
    labels.length < 2 ||
    hostname.includes(":") ||
    /^[\d.]+$/u.test(hostname)
  ) {
    return;
  }
  for (let count = 2; count <= labels.length; count += 1) {
    const domain = labels.slice(-count).join(".");
    setCookie(probe, domain, { days: 1, domain });
    const isAccepted = getCookie(probe) === domain;
    removeCookie(probe, domain);
    if (isAccepted) {
      return domain;
    }
  }
};

export interface SessionCookieOptions {
  appID: string;
  crossSite: boolean;
  rootHostname?: string | undefined;
}

/** The cookies through which the tabs of a visitor share one session. */
export const createSessionCookies = ({
  appID,
  crossSite,
  rootHostname,
}: SessionCookieOptions) => {
  const isCrossSite = crossSite && location.protocol === "https:";
  const prefix = rootHostname ? `${btoa(rootHostname)}-` : "";
  const names = {
    heartbeat: `${prefix}_lr_hb_-${appID}`,
    session: `${prefix}_lr_tabs_-${appID}`,
  };
  const get = (name: string) =>
    getCookie(name) ||
    (crossSite ? readStorage("localStorage", name) : undefined);
  const set = (name: string, value: Fields) => {
    const text = JSON.stringify(value);
    setCookie(name, text, {
      crossSite: isCrossSite,
      days: 1,
      domain: rootHostname,
    });
    if (crossSite) {
      writeStorage("localStorage", name, text);
    }
  };
  return {
    /** Remove what the tabs share. */
    clear() {
      for (const name of [names.heartbeat, names.session]) {
        removeCookie(name, rootHostname);
        writeStorage("localStorage", name, null);
      }
    },
    hasSession: () => Boolean(getCookie(names.session)),
    heartbeat: () => parseFields(get(names.heartbeat))?.heartbeat,
    session: () => parseFields(get(names.session)),
    setHeartbeat(time: number) {
      set(names.heartbeat, { heartbeat: time });
    },
    setSession(value: Fields) {
      set(names.session, value);
    },
  };
};
export type SessionCookies = ReturnType<typeof createSessionCookies>;
