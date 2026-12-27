import { cookieDomains, readCookie, writeCookie } from "@ownside/core/cookies";
import { sha256 } from "@ownside/core/crypto";

import type { Page, Partners, TrackOptions } from "./protocol.js";

export interface UserData {
  email?: string;
}
export interface Lintrk {
  (command?: string, data?: TrackOptions & UserData): void;
  q?: [string?, (TrackOptions & UserData)?][];
}

export interface WebsiteActions {
  scriptInitialized?: boolean;
  scriptInitializedPending?: boolean;
  enableDwellTracking?: boolean;
  minDwellSegmentMs?: number;
  pageInstanceId?: string;
  _DEBUG?: {
    disableScript: () => void;
    enableScript: () => void;
    setDebug: (value: boolean) => void;
  };
}

export interface LinkedInWindow extends Window, Partners {
  _wait_for_lintrk?: boolean;
  _already_called_lintrk?: boolean;
  lintrk?: Lintrk;
  ORIBILI?: WebsiteActions;
  webkit?: {
    messageHandlers?: {
      LIPixli?: { postMessage: (url: string) => void };
      LIWebsiteSignal?: { postMessage: (input: { requestId: string }) => void };
    };
  };
  androidLIWebsiteSignalMessageHandler?: {
    postMessage: (requestId: string) => void;
  };
}

const appleAgent = /\b(?:iPhone|iPad|Macintosh)\b.*\[LinkedInApp\]\/\d+/u;
const androidAgent = /\bAndroid\b.*\[LinkedInApp\]\/\d+/u;
const linkedInHost = /(?:^|\.)linkedin\.com$/u;

export const inApp = (browser: LinkedInWindow) => {
  const ios = appleAgent.test(browser.navigator.userAgent);
  const android = androidAgent.test(browser.navigator.userAgent);
  const signal = browser.webkit?.messageHandlers?.LIWebsiteSignal;
  return {
    active: ios || android,
    pixel: ios ? browser.webkit?.messageHandlers?.LIPixli : undefined,
    sent(requestId: string) {
      if (ios && signal) {
        const { postMessage } = signal;
        postMessage.call(signal, { requestId });
      }
      if (android && browser.androidLIWebsiteSignalMessageHandler) {
        const { postMessage } = browser.androidLIWebsiteSignalMessageHandler;
        postMessage.call(
          browser.androidLIWebsiteSignalMessageHandler,
          requestId
        );
      }
    },
    skipActions:
      ios && !signal && !linkedInHost.test(browser.location.hostname),
  };
};

export const image = (
  browser: LinkedInWindow,
  url: string,
  signal: AbortSignal,
  notify?: TrackOptions["commandCallback"]
) => {
  const bridge = inApp(browser).pixel;
  if (bridge) {
    const { postMessage } = bridge;
    postMessage.call(bridge, url);
    notify?.(true);
    return;
  }
  const pixel = new Image();
  // An empty address cancels the request, and the browser then reports an error.
  const cancel = () => {
    pixel.src = "";
  };
  signal.addEventListener("abort", cancel, { once: true });
  const settle = (loaded: boolean) => {
    signal.removeEventListener("abort", cancel);
    notify?.(loaded);
  };
  pixel.addEventListener("load", () => settle(true));
  pixel.addEventListener("error", () => settle(false));
  pixel.src = url;
};

/** Like an image, but the request survives a page that closes at once. */
export const lasting = async (
  browser: LinkedInWindow,
  url: string,
  signal: AbortSignal,
  notify?: TrackOptions["commandCallback"]
) => {
  if (inApp(browser).pixel || !("keepalive" in Request.prototype)) {
    image(browser, url, signal, notify);
    return;
  }
  let delivered = true;
  try {
    await fetch(url, {
      credentials: "include",
      keepalive: true,
      mode: "no-cors",
      signal,
    });
  } catch {
    delivered = false;
  }
  notify?.(delivered);
};

export const currentUrl = (browser: LinkedInWindow) =>
  browser.self !== browser.top && browser.document.referrer
    ? browser.document.referrer
    : browser.location.href;

const cookie = (name: string) => readCookie(name) ?? "";
// Version 1 stores advertising in the two least significant consent bits.
// Only consult these preferences on LinkedIn domains. They never grant site consent.
const preference = /^1;(?<mask>\d+);\d+;(?<fallback>\d+);.+$/u;
const advertisingAllowed = () => {
  const guest = cookie("li_gc");
  const member = cookie("li_mc");
  const encoded = cookie("liap") ? member || guest : guest || member;
  try {
    const raw =
      encoded.startsWith('"') && encoded.endsWith('"')
        ? encoded.slice(1, -1)
        : encoded;
    const fields = preference.exec(atob(raw))?.groups;
    const mask = Number(fields?.mask);
    if (!Number.isSafeInteger(mask)) {
      return false;
    }
    const advertising = mask % 4;
    return (
      advertising === 1 ||
      ((advertising === 0 || advertising === 3) && fields?.fallback === "1")
    );
  } catch {
    return false;
  }
};
const saveCookie = (name: string, value: string, days: number, domain = "") => {
  const expires = new Date(Date.now() + days * 86_400_000).toUTCString();
  writeCookie(
    name,
    encodeURIComponent(value),
    `expires=${expires}${domain ? `;domain=${domain}` : ""};path=/`
  );
};
const attribution = (browser: LinkedInWindow, name: string, days: number) => {
  const { hostname } = browser.location;
  const search = new URL(currentUrl(browser)).search.slice(1).split("&");
  const raw = search.find((pair) => pair.startsWith(`${name}=`))?.split("=")[1];
  if (linkedInHost.test(hostname) && !advertisingAllowed()) {
    return "";
  }
  if (!raw) {
    return cookie(name);
  }
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return cookie(name);
  }
  for (const domain of cookieDomains(hostname)) {
    saveCookie(name, value, days, domain);
    const stored = cookie(name);
    if (stored) {
      return stored;
    }
  }
  saveCookie(name, value, days);
  return cookie(name);
};

export const clearAttribution = (browser: LinkedInWindow) => {
  for (const name of ["li_fat_id", "li_giant"]) {
    for (const domain of ["", ...cookieDomains(browser.location.hostname)]) {
      saveCookie(name, "", -1, domain);
    }
  }
};

export const randomId = () => {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    ""
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
};

export const newPage = (
  browser: LinkedInWindow,
  ids: Page["ids"],
  userHash: Page["userHash"]
): Page => ({
  ids,
  liFatId: attribution(browser, "li_fat_id", 30),
  liGiant: attribution(browser, "li_giant", 7),
  pageLoadId: randomId(),
  userHash,
});

const validEmail =
  /^(?:[^<>()[\]\\.,;:\s@"]+(?:\.[^<>()[\]\\.,;:\s@"]+)*|".+")@(?:\[(?:\d{1,3}\.){3}\d{1,3}\]|(?:[a-z\d-]+\.)+[a-z]{2,})$/iu;

export const hashEmail = async (
  email?: string,
  onMissingCrypto?: () => void
) => {
  const normalized = email?.trim().toLowerCase();
  if (!normalized || !validEmail.test(normalized)) {
    return null;
  }
  if (!globalThis.crypto?.subtle) {
    onMissingCrypto?.();
    return null;
  }
  return await sha256(normalized);
};
