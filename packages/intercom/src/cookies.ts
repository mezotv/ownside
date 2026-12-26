import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { fieldsOf, isFlag, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const week = 604_800_000;
/** About nine months, the lifetime Intercom gives to its visitor cookies. */
const visitorAge = 23_330_000_000;

export const cookieNames = (appId: string) => ({
  device: `intercom-device-id-${appId}`,
  session: `intercom-session-${appId}`,
  visitor: `intercom-id-${appId}`,
});

export const readIdentityCookies = (appId: string) => {
  const names = cookieNames(appId);
  return {
    anonymousId: readCookie(names.visitor),
    anonymousSession: readCookie(names.session),
    device: readCookie(names.device),
  };
};

const domainOf = (settings: Fields, app: Fields) => {
  if (settings.cookie_domain === "none") {
    return "";
  }
  const origin = textOf(app.origin_cookie_domain);
  const host = origin ? `.${origin}` : window.location.hostname;
  return host === "localhost" ? "" : `; domain=${host}`;
};

interface Attributes {
  domain: string;
  expires: number;
  policy: string;
}
const write = (
  name: string,
  value: string,
  { domain, expires, policy }: Attributes
) =>
  writeCookie(
    name,
    encodeURIComponent(value),
    `path=/${domain}; expires=${new Date(expires).toUTCString()}${policy}`
  );

/** The IDs that were stored last. Intercom does not store the same ID twice. */
export interface Stored {
  session?: string | undefined;
  visitor?: string | undefined;
}

/** Store what a ping returned about the visitor. */
export const saveIdentityCookies = (
  appId: string,
  ping: Fields,
  settings: Fields,
  stored: Stored
) => {
  const app = fieldsOf(ping.app);
  const features = fieldsOf(fieldsOf(ping.modules).features);
  const crossSite = isFlag(features.cross_site_cookies)
    ? features.cross_site_cookies
    : false;
  const secure = crossSite || features.cookie_secure_flag === true;
  const domain = domainOf(settings, app);
  const policy = `; samesite=${crossSite ? "none" : "lax"}${secure ? "; secure" : ""}`;
  const names = cookieNames(appId);
  const user = fieldsOf(ping.user);
  const duration = numberOf(settings.session_duration);
  const now = Date.now();
  const visitor = textOf(user.anonymous_id);
  const limited = Boolean(user.requires_cookie_consent);
  if (visitor && visitor !== stored.visitor) {
    stored.visitor = visitor;
    write(names.visitor, visitor, {
      domain,
      expires: now + (duration ?? (limited ? week : visitorAge)),
      policy,
    });
  }
  const session = textOf(ping.anonymous_session);
  if (session && session !== stored.session) {
    stored.session = session;
    const expiry = numberOf(ping.session_expiry);
    write(names.session, session, {
      domain,
      expires: expiry ? expiry * 1000 : now + (duration ?? week),
      policy,
    });
  }
  write(names.device, readCookie(names.device) ?? crypto.randomUUID(), {
    domain,
    expires: now + visitorAge,
    policy,
  });
};

/** Forget the visitor. The device ID stays, as it does in Intercom's script. */
export const clearIdentityCookies = (
  appId: string,
  settings: Fields,
  app: Fields
) => {
  const names = cookieNames(appId);
  const domain = domainOf(settings, app);
  for (const name of [names.visitor, names.session]) {
    write(name, "", { domain, expires: 0, policy: "" });
  }
};

/**
 * Delete all visitor cookies, also those of a workspace that the page left. The
 * workspace chooses the domain, so every domain of this page is tried.
 */
export const forgetVisitor = () => {
  const domains = cookieDomains(window.location.hostname);
  const scopes = ["", ...domains.map((domain) => `; domain=.${domain}`)];
  const policy =
    window.location.protocol === "https:" ? "; samesite=none; secure" : "";
  for (const [name] of cookieEntries()) {
    if (/^intercom-(?:device-id|id|session)-/u.test(name)) {
      for (const domain of scopes) {
        write(name, "", { domain, expires: 0, policy });
      }
    }
  }
};

/** Whether Intercom's own usage metrics are allowed on sites that ask first. */
export const allowsMetrics = (user: Fields) =>
  !user.requires_cookie_consent ||
  (readCookie("gtm_cookie_consent") ?? "").split("+").includes("analytics");
