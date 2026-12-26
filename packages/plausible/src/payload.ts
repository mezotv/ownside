import { isCallable } from "@ownside/core/callable";
import { isAutomated, isLocalPage } from "@ownside/core/page";
import { readStorage } from "@ownside/core/storage";

import type { EventOptions, EventPayload, PlausibleOptions } from "./types.js";

export const version = 37;

interface Host extends Window {
  /** The vendor's own switch for tracking automated browsers. */
  __plausible?: boolean;
}

/** Match a path against a pattern in which * stays within a segment and ** does not. */
const matchesPath = (pattern: string) => {
  const source = pattern
    .trim()
    .replaceAll("**", ".*")
    .replaceAll(/(?<before>[^.])\*/gu, String.raw`$<before>[^\s/]*`);
  try {
    return new RegExp(`^${source}/?$`, "u").test(location.pathname);
  } catch {
    return false;
  }
};

/** Explain why an event must be skipped. An empty reason is not logged. */
export const skipReason = (
  name: string,
  { captureOnLocalhost = false, exclude, include }: PlausibleOptions
) => {
  const host: Host = window;
  if (!captureOnLocalhost) {
    if (isLocalPage(location)) {
      return "localhost";
    }
    if (isAutomated(host) && !host.__plausible) {
      return "";
    }
  }
  if (readStorage("localStorage", "plausible_ignore") === "true") {
    return "localStorage flag";
  }
  if (
    name === "pageview" &&
    ((include?.length && !include.some(matchesPath)) ||
      exclude?.some(matchesPath))
  ) {
    return "exclusion rule";
  }
};

export const buildPayload = (
  name: string,
  details: EventOptions,
  { customProperties, domain, hashBasedRouting = false }: PlausibleOptions
) => {
  const payload: EventPayload = {
    d: domain,
    n: name,
    r: document.referrer || null,
    u: details.u || details.url || location.href,
    v: version,
  };
  const shared = isCallable(customProperties)
    ? customProperties(name)
    : customProperties;
  if (details.props) {
    payload.p = details.props;
  }
  if (shared) {
    payload.p = { ...shared, ...details.props };
  }
  if (details.meta) {
    payload.m = JSON.stringify(details.meta);
  }
  if (details.interactive === false) {
    payload.i = false;
  }
  if (details.revenue) {
    payload.$ = details.revenue;
  }
  if (hashBasedRouting) {
    payload.h = 1;
  }
  return payload;
};
