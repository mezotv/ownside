import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, isNumber, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AttributionKeeper } from "./attribution.js";
import type { HandoffTiming } from "./clickable.js";
import { parseUrl } from "./protocol.js";
import { parseConfig, schedulerUrl } from "./scheduler-links.js";
import type { Handoff } from "./scheduler-links.js";
import type { HandoffConfig, SchedulerTheme } from "./settings.js";

const pendingKey = "__default_pending_scheduler_handoff__";
const linkKey = "__default_configured_scheduler_link__";
const hashName = "__dflt_scheduler_handoff";
const minute = 60_000;
const longestId = 128;
const longestWait = 600_000;

export interface PendingScheduler {
  config: HandoffConfig | undefined;
  signature: string | undefined;
  theme: SchedulerTheme | undefined;
  timing: HandoffTiming | undefined;
  url: string;
}

const encode = (value: Fields) =>
  btoa(encodeURIComponent(JSON.stringify(value)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/u, "");
const decodeText = (text: string) =>
  atob(text.replaceAll("-", "+").replaceAll("_", "/"));
const decode = (text: string) => {
  try {
    return parseFields(decodeURIComponent(decodeText(text)));
  } catch {
    return null;
  }
};

const parseTiming = (value: Value): HandoffTiming | undefined => {
  const fields = fieldsOf(value);
  const { hiddenDuringWait, submitToResponseMs, submittedAt, warmupWaitMs } =
    fields;
  if (
    !isNumber(submittedAt) ||
    !isNumber(submitToResponseMs) ||
    submittedAt > Date.now() ||
    submitToResponseMs < 0 ||
    submitToResponseMs > longestWait
  ) {
    return undefined;
  }
  const text = (name: string, limit = longestId) =>
    textOf(fields[name])?.slice(0, limit) || undefined;
  return {
    anonymousId: text("anonymousId"),
    hiddenDuringWait: hiddenDuringWait === true || undefined,
    htmlFormId: text("htmlFormId"),
    listener: text("listener"),
    path: text("path", 2000),
    pixelFormId: text("pixelFormId"),
    requestId: text("requestId"),
    serverTiming: text("serverTiming", 2000),
    sessionId: text("sessionId"),
    submissionSource: text("submissionSource"),
    submitToResponseMs,
    submittedAt,
    warmupWaitMs: isNumber(warmupWaitMs) ? warmupWaitMs : undefined,
    workflowExecutionId: text("workflowExecutionId"),
  };
};
const parsePending = (
  value: Fields | null | undefined,
  reject: (reason: string) => void
): PendingScheduler | undefined => {
  const address = textOf(value?.schedulerUrl);
  const isFresh = isNumber(value?.expiresAt) && value.expiresAt > Date.now();
  const url =
    value?.version === 1 && isFresh && address
      ? schedulerUrl(address, reject)
      : null;
  const theme = (["auto", "dark", "light"] as const).find(
    (name) => name === value?.theme
  );
  return value && url
    ? {
        config: parseConfig(value.handoffConfig),
        signature: textOf(value.signature) || undefined,
        theme,
        timing: parseTiming(value.timing),
        url: url.href,
      }
    : undefined;
};

/** Split the scheduler from the other parts of an address's hash. */
const splitHash = (hash: string) => {
  const text = hash.replace(/^#/u, "");
  const index = text.indexOf("?");
  const route = index === -1 ? "" : text.slice(0, index);
  const query = new URLSearchParams(text.slice(index + 1));
  const payload = query.get(hashName);
  query.delete(hashName);
  const rest = query.toString();
  return {
    payload,
    rest: [route, rest].filter(Boolean).join("?"),
  };
};
const cleanAddress = () => {
  const { payload, rest } = splitHash(location.hash);
  if (payload) {
    const url = new URL(location.href);
    url.hash = rest;
    history.replaceState(history.state, "", url);
  }
};
const readPending = () => readStorage("sessionStorage", pendingKey);
const forgetPending = () => writeStorage("sessionStorage", pendingKey, null);
/** Delete the scheduler that waits for the next page. It names the visitor. */
export const forgetHandoff = () => {
  forgetPending();
  writeStorage("sessionStorage", linkKey, null);
};

const linkOf = (address: string) => {
  const url = parseUrl(address);
  return url
    ? { origin: url.origin, pathname: url.pathname.replace(/(?<=.)\/$/u, "") }
    : undefined;
};
/** Whether this tab got the scheduler from an answer before. */
const isConfigured = (address: string) => {
  const saved = parseFields(readStorage("sessionStorage", linkKey));
  const link = linkOf(address);
  return (
    link !== undefined &&
    saved?.origin === link.origin &&
    saved.pathname === link.pathname
  );
};
const isForeign = (link: string | undefined) =>
  Boolean(link) && parseUrl(link ?? "")?.origin !== location.origin;
/** Addresses can be forged. Keep only links that stay on this site. */
const localConfig = (
  config: HandoffConfig | undefined,
  reject: (reason: string) => void
) => {
  if (!config) {
    return;
  }
  const kept = { ...config };
  const isDropped =
    isForeign(kept.redirectOnBooked) || isForeign(kept.redirectOnNotBooked);
  if (isForeign(kept.redirectOnBooked)) {
    delete kept.redirectOnBooked;
  }
  if (isForeign(kept.redirectOnNotBooked)) {
    delete kept.redirectOnNotBooked;
  }
  if (!kept.redirectOnBooked) {
    delete kept.redirectOnBookedDelaySeconds;
  }
  if (isDropped) {
    reject("hash_redirect_dropped");
  }
  return kept;
};

const bytes = (text: string) =>
  Uint8Array.from(text, (character) => character.codePointAt(0) ?? 0);
/** Check that Default signed the address of a scheduler. */
const verify = async (
  key: string | undefined,
  address: string,
  signature: string
) => {
  if (!key || !globalThis.crypto?.subtle) {
    return "signature_unverifiable";
  }
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  let publicKey: CryptoKey;
  try {
    publicKey = await crypto.subtle.importKey(
      "spki",
      bytes(atob(key)),
      algorithm,
      false,
      ["verify"]
    );
  } catch {
    return "signature_unverifiable";
  }
  try {
    const url = new URL(address);
    const link = linkOf(address);
    const text = `${link?.origin}${link?.pathname}${url.search}${url.hash}`;
    const isValid = await crypto.subtle.verify(
      { hash: "SHA-256", name: "ECDSA" },
      publicKey,
      bytes(decodeText(signature)),
      new TextEncoder().encode(text)
    );
    return isValid ? undefined : "signature_rejected";
  } catch {
    return "signature_rejected";
  }
};

interface HandoffOptions {
  attribution: AttributionKeeper;
  reject: (reason: string) => void;
  verifyKey: () => string | undefined;
}
/** Carry a scheduler over to the page that shows it. */
export const handoffs = ({
  attribution,
  reject,
  verifyKey,
}: HandoffOptions) => ({
  clear() {
    forgetPending();
    cleanAddress();
  },
  /** Prepare another page, and return the address that opens it. */
  forward(
    { config, landing, minutes, signature, url }: Handoff,
    timing: HandoffTiming | undefined,
    theme?: SchedulerTheme
  ) {
    writeStorage("sessionStorage", linkKey, JSON.stringify(linkOf(url)));
    const page = landing ? parseUrl(landing) : null;
    if (!page || !/^https?:$/u.test(page.protocol)) {
      return;
    }
    if (/^\/(?:book|embed)\//u.test(page.pathname)) {
      attribution.decorate(page);
    }
    const pending = {
      expiresAt: Date.now() + (minutes ? minutes + 2 : 30) * minute,
      handoffConfig: config && { ...config },
      schedulerUrl: url,
      signature,
      theme,
      timing: timing && { ...timing },
      version: 1,
    };
    const isLocal = page.origin === location.origin;
    if (
      isLocal &&
      writeStorage("sessionStorage", pendingKey, JSON.stringify(pending))
    ) {
      return page.href;
    }
    if (!signature) {
      if (isLocal) {
        reject("handoff_storage_unavailable");
      }
      return;
    }
    const { rest } = splitHash(page.hash);
    const mark = `${hashName}=${encode(pending)}`;
    const isRoute = rest !== "" && !/[&=]/u.test(rest);
    const joint = isRoute ? "?" : "&";
    page.hash = rest
      ? `${rest}${rest.includes("?") ? "&" : joint}${mark}`
      : mark;
    return page.href;
  },
  /** Find a scheduler that the previous page left for this one. */
  async receive(): Promise<PendingScheduler | undefined> {
    const saved = parsePending(parseFields(readPending()), reject);
    if (saved) {
      return saved;
    }
    forgetPending();
    const { payload } = splitHash(location.hash);
    if (!payload) {
      return undefined;
    }
    cleanAddress();
    const pending = parsePending(decode(payload), reject);
    if (!pending) {
      return undefined;
    }
    if (!isConfigured(pending.url)) {
      const problem = pending.signature
        ? await verify(verifyKey(), pending.url, pending.signature)
        : "unsigned_scheduler_rejected";
      if (problem) {
        reject(problem);
        return undefined;
      }
    }
    return { ...pending, config: localConfig(pending.config, reject) };
  },
});
export type Handoffs = ReturnType<typeof handoffs>;
