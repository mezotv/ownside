import { cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { decode } from "../encoding.js";
import type { Tracker } from "../tracker.js";
import { isToken } from "../visit.js";

const clientKey = "onsite_client_id";
const tokenKey = "atlas_token";
const previewKey = "customer-hub-hub-preview-token";

/** The session of a customer who is logged in to the Customer Hub. */
export const readToken = () =>
  readStorage("localStorage", tokenKey) || undefined;

/**
 * A random ID of this browser for the services of the Customer Hub. A visitor who has
 * refused gets no new one.
 */
export const hubClient = (signal: AbortSignal) => {
  const stored = readStorage("localStorage", clientKey);
  if (stored || signal.aborted) {
    return stored;
  }
  const fresh = globalThis.crypto?.randomUUID?.();
  if (fresh) {
    writeStorage("localStorage", clientKey, fresh);
  }
  return fresh ?? null;
};

/** The token by which Klaviyo recognizes a visitor who is not logged in. */
export const recognition = ({ identity }: Tracker) => {
  const stored = readStorage("sessionStorage", "_kx");
  const given = new URLSearchParams(location.search).get("_kx");
  return (
    identity.exchangeId ||
    (stored && decode(stored)) ||
    (given && isToken(given) && given) ||
    undefined
  );
};

/**
 * Whether a merchant looks at a draft. Nothing is reported then. The token moves from the
 * address into the session, so that it does not reach reports or shared links.
 */
export const isPreview = () => {
  const address = new URL(location.href);
  const token = address.searchParams.get("hub-preview");
  if (!token) {
    return Boolean(readStorage("sessionStorage", previewKey));
  }
  writeStorage("sessionStorage", previewKey, token);
  address.searchParams.delete("hub-preview");
  history.replaceState(history.state, "", address);
  return true;
};

/** The draft that a merchant looks at. */
export const previewToken = () =>
  isPreview()
    ? (readStorage("sessionStorage", previewKey) ?? undefined)
    : undefined;

/** Visitors can turn off the anonymous reports of the Customer Hub. */
export const refusesReports = () =>
  cookieEntries().some(
    ([name, value]) => name === "__kla_off" && value === "true"
  );
