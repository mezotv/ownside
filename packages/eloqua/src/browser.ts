import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const readValue = (name: string) => {
  const raw = cookieEntries().find(([key]) => key === name)?.[1];
  return raw === undefined ? undefined : decode(raw);
};

/** Eloqua packs several values into one cookie, separated by ampersands. */
export const readGuid = () =>
  readValue("ELOQUA")
    ?.split("&")
    .find((part) => part.trim().startsWith("GUID="))
    ?.split("=", 2)[1];

const visitedCookie = "ELQSITEVISITED";
export const firstVisit = () => {
  if (readValue(visitedCookie) === "YES") {
    return false;
  }
  // Eloqua asks for a site-wide cookie, but browsers reject that write from a script.
  writeCookie(visitedCookie, "YES", "");
  return true;
};

export const clearCookies = () => {
  const expired = "expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0";
  writeCookie(visitedCookie, "", expired);
  writeCookie(visitedCookie, "", `path=/; ${expired}`);
  for (const domain of cookieDomains(location.hostname)) {
    writeCookie("ELOQUA", "", `path=/; domain=${domain}; ${expired}`);
  }
  writeCookie("ELOQUA", "", `path=/; ${expired}`);
};

/** Request a tracking pixel and settle once the browser finishes with it. */
export const loadPixel = async (url: string) => {
  const settled = Promise.withResolvers<boolean>();
  const image = new Image(1, 1);
  image.addEventListener("load", () => settled.resolve(true), { once: true });
  image.addEventListener("error", () => settled.resolve(false), { once: true });
  image.src = url;
  await settled.promise;
};

/** Read a reply that Eloqua would run as a script. The text is never executed. */
export const requestText = async (url: string, signal: AbortSignal) => {
  try {
    const response = await fetch(url, { credentials: "include", signal });
    return response.ok ? await response.text() : undefined;
  } catch {
    // The request still reaches Eloqua when CORS hides its reply.
  }
};
