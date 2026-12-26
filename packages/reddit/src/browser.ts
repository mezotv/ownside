import {
  cookieEntries,
  cookieDomains,
  writeCookie,
} from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";

import { persistable } from "./protocol.js";

const campaignKeys = new Set([
  "rdt_cid",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_name",
]);
const query = (url: URL) => {
  const pairs = url.search
    .slice(1)
    .split("&")
    .filter((pair) => campaignKeys.has(pair.split("=")[0] ?? ""));
  return pairs.length ? `?${pairs.join("&")}` : "";
};
export const pageURL = (url: URL) =>
  `${url.origin}${url.pathname}${query(url)}`.slice(0, 2048);
export const referringURL = (referrer: string, url: URL) => {
  if (!URL.canParse(referrer)) {
    return "";
  }
  const ref = new URL(referrer);
  if (!["https:", "http:"].includes(ref.protocol)) {
    return "";
  }
  const origin = `${ref.protocol}//${ref.hostname}`;
  return (
    ref.hostname === url.hostname
      ? `${origin}${ref.pathname}${query(ref)}`
      : `${origin}/`
  ).slice(0, 2048);
};
const clickId = (url: URL) =>
  url.search
    .slice(1)
    .split("&")
    .find((pair) => pair.startsWith("rdt_cid="))
    ?.split("=")[1] ?? "";
export const snapshot = () => {
  const local = new URL(location.href);
  let url = local;
  let { referrer } = document;
  let frameStatus = "";
  const framed = window.self !== window.top;
  if (framed) {
    try {
      if (window.top) {
        url = new URL(window.top.location.href);
        ({ referrer } = window.top.document);
      }
    } catch {
      const parent = location.ancestorOrigins?.[0];
      const origin = referringURL(referrer, local);
      frameStatus = "0";
      if (
        parent &&
        referrer.startsWith(`${parent}/`) &&
        origin &&
        parent !== local.origin
      ) {
        frameStatus = "1";
        url = new URL(origin);
      }
    }
  }
  const direct = clickId(local);
  const top = direct ? "" : clickId(url);
  const ref =
    direct || top || !URL.canParse(referrer) ? "" : clickId(new URL(referrer));
  return {
    click: direct || top || ref,
    frameStatus,
    framed,
    fromReferrer: Boolean(ref),
    fromTop: Boolean(top),
    localHref: local.href,
    referrer: referringURL(referrer, frameStatus ? local : url),
    url: pageURL(url),
  };
};

const cookieValues = (name: string) =>
  cookieEntries()
    .filter(([key]) => key === name)
    .map(([, value]) => value);
export const readCookie = (name: string) => cookieValues(name)[0] ?? "";
const domains = () => {
  const host = location.hostname.replace(/\.$/u, "");
  const labels = host.split(".");
  if (labels.length < 2 || Number.isFinite(Number(labels.at(-1)))) {
    return [host];
  }
  return cookieDomains(host);
};
const store = (name: string, value: string) => {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  for (const domain of domains()) {
    writeCookie(
      name,
      value,
      `Domain=.${domain}; Max-Age=${value ? 7_776_000 : 0}; Path=/; SameSite=Strict${secure}`
    );
    if (value && readCookie(name) === value) {
      break;
    }
  }
};
export const clearCookies = () => {
  for (const name of ["_rdt_uuid", "_rdt_em", "_rdt_pn", "_rdt_cid"]) {
    store(name, "");
  }
};
export const matchingCookie = (key: string, value: string) => {
  if (key === "em") {
    store("_rdt_em", value);
  }
  if (key === "pn") {
    store("_rdt_pn", `${value}:`);
  }
};
const visitorUuid = () => {
  try {
    return randomId();
  } catch {
    // A blocked randomness source must not prevent cookieless delivery.
    return "";
  }
};
export const enableCookies = (click: string, config: URLSearchParams) => {
  const [first] = cookieValues("_rdt_uuid")
    .filter((value) => /^\d+\.[\da-f-]{36}$/iu.test(value))
    .toSorted((a, b) => Number(a.split(".")[0]) - Number(b.split(".")[0]));
  const uuid = first?.split(".")[1] ?? visitorUuid();
  if (uuid) {
    store("_rdt_uuid", first ?? `${Date.now()}.${uuid}`);
  }
  const attribution = click || readCookie("_rdt_cid");
  if (attribution) {
    store("_rdt_cid", attribution);
  }
  const remembered = new Set<string>();
  for (const key of ["em", "pn"]) {
    const [saved] = readCookie(`_rdt_${key}`).split(":");
    if (saved && persistable(saved) && !config.has(key)) {
      config.set(key, saved);
      remembered.add(key);
    }
    const current = config.get(key);
    if (current) {
      matchingCookie(key, current);
    }
  }
  return { click: attribution, remembered, uuid };
};

const endpoint = "https://alb.reddit.com/rp";
const encode = (fields: URLSearchParams) =>
  Array.from(
    fields,
    ([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
  ).join("&");
const required = new Set([
  "ts",
  "id",
  "event",
  "uuid",
  "aaid",
  "external_id",
  "idfa",
  "integration",
  "opt_out",
  "sh",
  "sw",
  "v",
  "dpm",
  "dpcc",
  "dprc",
  "db",
  "mthd",
  "partner",
  "partner_version",
]);
const maxImageLength = 8178;
export const fallbackURL = (fields: URLSearchParams, reason: number) => {
  const params = new URLSearchParams(fields);
  params.set("mthd", "FGET");
  params.set("db", `${params.get("db")}.fgr-${reason}`);
  const url = () => `${endpoint}.gif?${encode(params)}`;
  let truncated = false;
  for (const key of [
    "pm",
    "partner_ids",
    "m.products",
    "auto_pn",
    "auto_em",
    "drfr",
    "esurl",
    "lead_ids",
    ...[...params.keys()].toReversed(),
  ]) {
    if (url().length <= maxImageLength) {
      break;
    }
    if (!required.has(key) && params.has(key)) {
      params.delete(key);
      if (!truncated) {
        params.set("db", `${params.get("db")}.drp-1`);
        truncated = true;
      }
    }
  }
  const result = url();
  return result.length <= maxImageLength ? result : "";
};
export const transport = () => {
  let failed = false;
  return async (params: URLSearchParams, signal: AbortSignal) => {
    if (signal.aborted) {
      return;
    }
    let reason = failed ? 2 : 1;
    if (!failed && typeof fetch !== "undefined") {
      const queryFields = new URLSearchParams();
      for (const key of ["id", "event", "click_id"]) {
        const val = params.get(key);
        if (val) {
          queryFields.set(key, val);
        }
      }
      params.set("mthd", "POST");
      const body = encode(params);
      const timeout = AbortSignal.timeout(8000);
      try {
        const response = await fetch(`${endpoint}?${encode(queryFields)}`, {
          body,
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          keepalive: body.length <= 60_000,
          method: "POST",
          signal: AbortSignal.any([signal, timeout]),
        });
        if (response.ok) {
          return;
        }
        if (response.status >= 500) {
          reason = 6;
        } else if (response.status >= 400) {
          reason = 7;
        } else {
          reason = 4;
        }
      } catch (error) {
        if (timeout.aborted) {
          reason = 5;
        } else if (error instanceof TypeError) {
          reason = 8;
        } else {
          reason = 3;
        }
      }
    }
    if (signal.aborted) {
      return;
    }
    failed = true;
    const url = fallbackURL(params, reason);
    if (url) {
      const pixel = new Image();
      pixel.src = url;
    }
  };
};
