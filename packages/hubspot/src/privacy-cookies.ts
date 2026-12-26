import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

const day = 86_400_000;
const past = new Date(1000);

export const choiceCookie = "__hs_cookie_cat_pref";
export const gpcCookie = "__hs_gpc_banner_dismiss";
export const noticeCookie = "__hs_notify_banner_dismiss";
export const retiredCookies = ["__hs_opt_out", "__hs_initial_opt_in"];
/** Everything that a withdrawal removes. An opt-out of tracking stays: it is an objection. */
export const visitorCookies = [
  ...retiredCookies,
  choiceCookie,
  gpcCookie,
  noticeCookie,
  "__hssc",
  "__hssrc",
  "__hstc",
  "hubspotutk",
  "messagesUtk",
];

/** The cookies that identify a visitor and a visit. */
const identityCookies = ["__hssc", "__hssrc", "__hstc", "hubspotutk"];
/**
 * Remove a cookie from this host and from every domain above it. An account's own
 * script names the domain, so this page may not know where an earlier visit wrote.
 */
export const removeEverywhere = (names: readonly string[]) => {
  const places = ["", ...cookieDomains(location.hostname)];
  const pairs = names.flatMap((name) =>
    places.map((place) => [name, place] as const)
  );
  for (const [name, place] of pairs) {
    const domain = place && `; Domain=.${place}`;
    writeCookie(
      name,
      "",
      `Expires=${past.toUTCString()}; Path=/${domain}; SameSite=Lax`
    );
  }
};
export const forgetIdentity = () => removeEverywhere(identityCookies);
export const forgetVisitor = () => removeEverywhere(visitorCookies);

/** The cookies that HubSpot's banner owns or clears. */
export const privacyCookies = () => {
  let domain = "";
  let isHostOnly = false;
  let isSecure = false;

  const write = (name: string, value: string, expires: Date) => {
    const place = !isHostOnly && domain ? `; Domain=${domain}` : "";
    const site = isSecure ? "SameSite=None; Secure" : "SameSite=Lax";
    writeCookie(
      name,
      value,
      `Expires=${expires.toUTCString()}; Path=/${place}; ${site}`
    );
  };
  const remove = (name: string) => write(name, "", past);
  return {
    /** Use a cookie domain when it covers this page. The shortest one wins. */
    addDomain(candidate: string) {
      const dotted = candidate.startsWith(".") ? candidate : `.${candidate}`;
      if (
        `.${location.hostname}`.endsWith(dotted) &&
        (!domain || candidate.length < domain.length)
      ) {
        domain = candidate;
      }
    },
    get(name: string) {
      const raw = cookieEntries().find(([key]) => key === name)?.[1] ?? "";
      try {
        return decodeURI(raw);
      } catch {
        return raw;
      }
    },
    remove,
    /** Google Analytics keeps one cookie per property. */
    removeAnalytics() {
      for (const [name] of cookieEntries()) {
        if (/^_ga_[a-z\d]+$/iu.test(name)) {
          remove(name);
        }
      }
    },
    /** Meta's browser ID may sit on any parent domain. */
    removeMeta() {
      const labels = location.hostname.split(".");
      for (let start = labels.length - 2; start >= 0; start -= 1) {
        const parent = labels.slice(start).join(".");
        writeCookie(
          "_fbp",
          "",
          `Expires=${past.toUTCString()}; Path=/; Domain=.${parent}; SameSite=Lax`
        );
      }
    },
    /** Keep a value for 180 days. */
    save: (name: string, value: string) =>
      write(name, encodeURI(value), new Date(Date.now() + 180 * day)),
    setHostOnly(value: boolean) {
      isHostOnly = value;
    },
    setSecure(value: boolean) {
      isSecure = value;
    },
  };
};
export type PrivacyCookies = ReturnType<typeof privacyCookies>;
