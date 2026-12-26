import { cookieDomains, writeCookie } from "@ownside/core/cookies";

/** Match a name also when some of its letters are percent-encoded. */
const spelled = (name: string) =>
  [...name]
    .map((letter) => {
      const code = (letter.codePointAt(0) ?? 0).toString(16);
      return `(?:${letter}|%${code.replace("f", "[fF]")})`;
    })
    .join("");
const emailToken = new RegExp(`${spelled("vgo_ee")}=[^&]+&?`, "gu");

/** Remove ActiveCampaign's email click token from an address. */
export const cleanAddress = (address: string) => {
  const parts = address.split("#");
  const hash = parts.length > 1 ? `#${parts.at(-1)}` : "";
  const base = address
    .replace(hash, "")
    .replaceAll(emailToken, "")
    .replace(/[?&]$/u, "");
  return base + hash;
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const readEmailToken = () => {
  const value = /[?&]vgo_ee=(?<token>[^&#]*)/u.exec(location.search)?.groups
    ?.token;
  return value ? decode(value.replaceAll("+", " ")) : "";
};

/** Join parameters in order and leave out the empty ones. */
export const buildQuery = (
  fields: readonly (readonly [string, string | null | undefined])[]
) =>
  fields
    .flatMap(([name, value]) =>
      value ? [`${name}=${encodeURIComponent(value)}`] : []
    )
    .join("&");

const rawCookie = (name: string) => {
  for (const entry of document.cookie.split("; ")) {
    const [key, value] = entry.split("=");
    if (key === name) {
      return value ?? "";
    }
  }
  return "";
};

// Try the widest domain first. A browser refuses public suffixes such as co.uk.
const storeWide = (name: string, value: string, lifetime: number) => {
  const expires = new Date(Date.now() + lifetime).toUTCString();
  for (const domain of cookieDomains(location.hostname)) {
    writeCookie(name, value, `domain=.${domain}; path=/; expires=${expires}`);
    if (rawCookie(name)) {
      return;
    }
  }
};

const visitorLifetime = 30 * 24 * 60 * 60 * 1000;
const tokenLifetime = 5000;
const tokenCookie = "temp_ee";
const visitorCookie = (account: string) => `prism_${account}`;

export const readVisitorCookie = (account: string) =>
  rawCookie(visitorCookie(account));
export const storeVisitorCookie = (account: string, id: string) =>
  storeWide(visitorCookie(account), id, visitorLifetime);

const forget = (name: string) => {
  for (const domain of ["", ...cookieDomains(location.hostname)]) {
    writeCookie(
      name,
      "",
      `${domain && `domain=.${domain}; `}path=/; max-age=0`
    );
  }
};
export const forgetVisitor = (account: string) => {
  forget(visitorCookie(account));
  forget(tokenCookie);
};

/** Read the token saved by the previous page, which redirected before reporting it. */
export const savedEmailToken = () => {
  try {
    return atob(rawCookie(tokenCookie));
  } catch {
    return "";
  }
};

const encode = (token: string) => {
  try {
    return btoa(token);
  } catch {
    return "";
  }
};

const pageIsMissing = async (allowed: boolean, signal: AbortSignal) => {
  const [entry, ...others] = performance.getEntriesByName(location.href);
  if (
    others.length === 0 &&
    entry instanceof PerformanceNavigationTiming &&
    entry.responseStatus
  ) {
    return entry.responseStatus === 404;
  }
  if (allowed) {
    return false;
  }
  try {
    const { status } = await fetch(location.href, { signal });
    return status === 404;
  } catch {
    return false;
  }
};

/**
 * Take the click token out of the address bar. Some sites answer the extra
 * parameter with a missing page, which then loads again without it.
 */
export const removeEmailToken = async (
  allowed: boolean,
  signal: AbortSignal
) => {
  if (!location.href.includes("vgo_ee")) {
    return;
  }
  const check = pageIsMissing(allowed, signal);
  storeWide(tokenCookie, encode(readEmailToken()), tokenLifetime);
  history.replaceState(
    history.state,
    document.title,
    cleanAddress(location.pathname + location.search + location.hash)
  );
  if ((await check) && !signal.aborted) {
    location.replace(location.href);
  }
};
