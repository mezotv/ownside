import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { SiteStorage } from "./storage.js";

const otherBrowsers = /edge|opera|opr|opios|fxios|firefox/iu;
export const isChrome = (agent: string) =>
  /chrome|crios/iu.test(agent) && !otherBrowsers.test(agent);
export const isFirefox = (agent: string) => /firefox|fxios/iu.test(agent);
export const isOpera = (agent: string) => /opera|opr|opios/iu.test(agent);
export const isSafari = (agent: string) =>
  /safari/iu.test(agent) &&
  !/chrome|crios/iu.test(agent) &&
  !otherBrowsers.test(agent);
export const isUnknownBrowser = (agent: string) =>
  !/chrome|firefox|safari|msie|trident|opios|opera|opr|crios|fxios|fbav/iu.test(
    agent
  );

const browserCode = (agent: string) => {
  const explorer = /(?:msie |edge\/|trident.*rv:)(?<version>\d+)/iu.exec(agent);
  if (/fbav/iu.test(agent)) {
    return "fb";
  }
  if (explorer) {
    return `i${explorer.groups?.version}`;
  }
  const tests = [
    [isFirefox, "f"],
    [isChrome, "c"],
    [isSafari, "s"],
    [isOpera, "o"],
  ] as const;
  return tests.find(([test]) => test(agent))?.[1] ?? "ob";
};
const screenCode = () => {
  const width = document.documentElement.clientWidth;
  if (width > 1366) {
    return "ws";
  }
  return width > 1024 ? "ms" : "ss";
};

/** Short codes for the device, browser and window that every report carries. */
export const deviceCodes = (state: Fields) => {
  const agent = navigator.userAgent.toLowerCase();
  const { brand, type } = fieldsOf(state.deviceInfo);
  const isWindows = /^(?!.*(?:windows phone|wpdesktop)).*windows nt/iu.test(
    agent
  );
  const codes = [
    type === "desktop" && "dk",
    type === "smartphone" && "d",
    type === "tablet" && "tb",
    /android/iu.test(agent) && !isWindows && "an",
    brand === "Apple" && type === "smartphone" && "ip",
    isWindows && "w",
    brand === "Apple" && type === "desktop" && "m",
    /x11/iu.test(agent) && "l",
    browserCode(agent),
    screenCode(),
    state.isNewUser === true && "fst",
  ].filter((code) => code !== false);
  return codes.map((code) => `${code}.`).join("");
};
export const isCrawler = () =>
  /specialagent|dybot/u.test(navigator.userAgent.toLowerCase());

const contentOf = (selector: string, attribute: string) =>
  document.querySelector(selector)?.getAttribute(attribute) || undefined;
/** The address that reports name, by the section's URL setting. */
export const reportedAddress = (method = "canonical>og>href") => {
  const { href } = location;
  const own = contentOf("meta[property='dy:url']", "content");
  if (own || method === "href") {
    return own ?? href;
  }
  const canonical = document.querySelector<HTMLLinkElement>(
    "link[rel='canonical']"
  );
  const open = contentOf("meta[property='og:url']", "content");
  const link = canonical?.href || undefined;
  return (
    (method === "og>canonical>href" ? (open ?? link) : (link ?? open)) ?? href
  );
};

/** The host of the referrer. Google keeps its path and search words. */
export const referrerSource = (state: Fields) => {
  const referrer = String(state.referrer || document.referrer || "");
  const [host = "", path = ""] = referrer.split("/").slice(2);
  if (host.includes("google")) {
    const search = referrer
      .split("?")[1]
      ?.split("&")
      .find((pair) => pair.includes("q="));
    return `${host}/${path.split("?")[0]}${search ? `?${search}` : ""}`;
  }
  return host === location.hostname ? "internal" : host;
};
export const cookieBytes = () => {
  try {
    return new TextEncoder().encode(document.cookie).length;
  } catch {
    return 0;
  }
};

/** Keep device details for pages that ask before the server answers. */
export const rememberDevice = (state: Fields, storage: SiteStorage) => {
  if (state.deviceInfo !== undefined) {
    storage.write("_dy_device", JSON.stringify(state.deviceInfo));
  }
  if (state.trafficSource !== undefined) {
    storage.write("_dy_tsrc", String(state.trafficSource));
  }
};
