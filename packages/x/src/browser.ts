import { readHints } from "@ownside/core/hints";
import { tryBeacon } from "@ownside/core/transport";

import { encode } from "./parameters.js";
import type { EmailMode, XPixelEvent } from "./parameters.js";

interface Capabilities extends Navigator {
  getBattery?: () => Promise<{ level: number; charging: boolean }>;
}

const device = function device(win: Window) {
  const { navigator: nav, screen } = win;
  const invalid = new Float32Array([
    Number.POSITIVE_INFINITY - Number.POSITIVE_INFINITY,
  ]);
  const architecture = new Uint8Array(invalid.buffer).at(3);
  const info = [
    new Intl.DateTimeFormat().resolvedOptions().timeZone,
    nav.languages?.join(",") ?? nav.language ?? "na",
    nav.vendor || "na",
    nav.platform || "na",
    architecture,
    screen.width,
    screen.height,
    nav.hardwareConcurrency || 0,
    screen.colorDepth,
    screen.availWidth,
    screen.availHeight,
    nav.maxTouchPoints || 0,
    nav.doNotTrack || "na",
    win.devicePixelRatio,
  ].join("&");
  return info.length < 1000 ? info : `${info.slice(0, 1000)}&end`;
};

export const browserInfo = function browserInfo(win: Window) {
  const nav: Capabilities = win.navigator;
  const hints: XPixelEvent = {};
  const battery: XPixelEvent = {};
  const fetchHints = async () => {
    const info = await readHints(
      ["model", "platformVersion", "fullVersionList"],
      nav
    );
    if (!info) {
      return;
    }
    if (info.model?.trim()) {
      hints.tw_ch_model = info.model.trim().slice(0, 64);
    }
    if (info.platformVersion?.trim()) {
      hints.tw_ch_pv = info.platformVersion.trim().slice(0, 32);
    }
    const versions = info.fullVersionList
      ?.map((item) => `${item.brand}/${item.version}`)
      .join(",");
    if (versions) {
      hints.tw_ch_fvl = versions.slice(0, 256);
    }
  };
  const fetchBattery = async () => {
    try {
      const status = await nav.getBattery?.();
      if (status) {
        battery.cv = `${Math.round(status.level * 100)}&${Number(status.charging)}`;
      }
    } catch {
      /* Battery status is optional. */
    }
  };
  const request = fetchHints();
  fetchBattery();
  let first = true;
  return async (unload: boolean) => {
    const fields = { dv: device(win), ...battery };
    if (first && !unload) {
      first = false;
      let timer: number | undefined;
      // oxlint-disable-next-line promise/avoid-new -- Adapt the callback timer in browsers without Promise.withResolvers.
      const timeout = new Promise<void>((resolve) => {
        timer = win.setTimeout(resolve, 200);
      });
      try {
        await Promise.race([request, timeout]);
      } finally {
        win.clearTimeout(timer);
      }
    }
    return { ...fields, ...hints };
  };
};

export const locationFields = function locationFields(
  win: Window,
  params: XPixelEvent
) {
  let reporting = win;
  try {
    if (win.top?.location.href) {
      reporting = win.top;
    }
  } catch {
    reporting = win;
  }
  const override = params.hide_page_location ? "" : params.page_location;
  const result: XPixelEvent = {
    ...params,
    tw_document_href: override ?? reporting.location.href,
    tw_iframe_status: String(Number(win.top !== win)),
  };
  delete result.page_location;
  delete result.hide_page_location;
  if (reporting.document.referrer) {
    result.tw_document_referrer = override ?? reporting.document.referrer;
  }
  return result;
};

const chrome = /Chrome\/|Chromium\//u;
const xDomain = /^(?:\S+\.)?x\.com$/u;

export const image = function image(
  doc: Document,
  url: string,
  signal: AbortSignal
) {
  const element = doc.createElement("img");
  element.width = 1;
  element.height = 1;
  element.style.display = "none";
  element.fetchPriority = "high";
  element.src = url;
  const append = () => doc.body.append(element);
  if (doc.body) {
    append();
  } else {
    doc.addEventListener("DOMContentLoaded", append, { once: true, signal });
  }
  signal.addEventListener("abort", () => element.remove(), { once: true });
  return element;
};

export const transport = function transport(
  win: Window,
  signal: AbortSignal,
  emailMode: EmailMode,
  report?: (
    element: HTMLImageElement,
    params: XPixelEvent,
    host: string
  ) => void
) {
  const { document: doc, navigator: nav } = win;
  const analytics = xDomain.test(win.location.hostname)
    ? "analytics.x.com"
    : "analytics.twitter.com";
  const test =
    new URLSearchParams(win.location.search).get("_twq_test_mode") === "1";
  const blocked = new Set<string>();
  let pending: { host: string; fallback: () => void }[] = [];
  signal.addEventListener(
    "abort",
    () => {
      pending = [];
    },
    { once: true }
  );
  doc.addEventListener(
    "securitypolicyviolation",
    (ev) => {
      if (
        ev.disposition === "report" ||
        !["connect-src", "default-src"].includes(ev.effectiveDirective)
      ) {
        return;
      }
      let hostname: string;
      try {
        ({ hostname } = new URL(ev.blockedURI));
      } catch {
        return;
      }
      blocked.add(hostname);
      for (const item of pending) {
        if (item.host === hostname) {
          item.fallback();
        }
      }
      pending = pending.filter((item) => item.host !== hostname);
    },
    { signal }
  );
  const beacon = function beacon(
    host: string,
    base: string,
    body: string,
    force: boolean
  ) {
    if (test || blocked.has(host) || (!force && chrome.test(nav.userAgent))) {
      return false;
    }
    return tryBeacon(
      `${base}p`,
      new Blob([body], { type: "application/x-www-form-urlencoded" }),
      nav
    );
  };
  return async (
    params: XPixelEvent,
    legacy: boolean,
    leave: boolean,
    force: boolean
  ) => {
    const body = await encode(params, emailMode);
    if (signal.aborted) {
      return;
    }
    for (const host of leave ? [analytics] : ["t.co", analytics]) {
      const base = `https://${host}/${legacy ? "" : "1/"}i/adsct`;
      const url = `${base}?${body}`;
      const fallback = () => {
        if (signal.aborted) {
          return;
        }
        const pixel = image(doc, url, signal);
        if (host === analytics) {
          report?.(pixel, params, host);
        }
      };
      if (beacon(host, base, body, force)) {
        if (pending.length >= 20) {
          pending.shift();
        }
        pending.push({ fallback, host });
      } else {
        fallback();
      }
    }
  };
};
