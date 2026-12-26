import { readStorage, writeStorage } from "@ownside/core/storage";

export const visitorParameter = "databuddy_anonymous_id";
export const sessionParameter = "databuddy_session_id";

const uuid = String.raw`[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}`;
const visitorId = new RegExp(`^anon_${uuid}$`, "u");
const sessionId = new RegExp(`^sess_${uuid}$`, "u");
const resetKey = "databuddy_url_ids_reset";

/** Remove the IDs from the address yourself, for example through your router. */
export type CleanUrl = boolean | ((address: string) => void);

/** Read the IDs that a linked site added to the address. */
export const readPageIds = () => {
  const search = new URLSearchParams(location.search);
  const find = (names: string[], pattern: RegExp) =>
    names
      .flatMap((name) => search.getAll(name))
      .find((value) => pattern.test(value));
  return {
    anonymousId: find([visitorParameter, "anonId"], visitorId),
    sessionId: find([sessionParameter, "sessionId"], sessionId),
  };
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};
/** Remove the IDs from an address without changing how the rest is encoded. */
export const withoutPageIds = (address: string) => {
  const url = new URL(address);
  const parameters = url.search.slice(1).split("&");
  const kept = parameters.filter((parameter) => {
    const [encodedName = ""] = parameter.split("=", 1);
    const name = decode(encodedName);
    const value = decode(parameter.slice(encodedName.length + 1));
    return !(
      name === visitorParameter ||
      name === sessionParameter ||
      (name === "anonId" && visitorId.test(value)) ||
      (name === "sessionId" && sessionId.test(value))
    );
  });
  if (kept.length < parameters.length) {
    url.search = kept.length ? `?${kept.join("&")}` : "";
    return url.href;
  }
  return address;
};

export const cleanPageAddress = (cleanUrl: CleanUrl = true) => {
  const cleaned = withoutPageIds(location.href);
  if (cleaned === location.href || cleanUrl === false) {
    return;
  }
  try {
    if (cleanUrl === true) {
      history.replaceState(history.state, "", cleaned);
    } else {
      cleanUrl(cleaned);
    }
  } catch {
    // The IDs stay in the address.
  }
};

/** Pages that ignore the IDs in their address without a stored mark. */
const rejecting = new WeakSet<Window>();
export const acceptsPageIds = () =>
  !rejecting.has(window) &&
  readStorage("localStorage", resetKey) !== "true" &&
  readStorage("sessionStorage", resetKey) !== "true";
/** Remove the stored mark. This page still ignores the IDs in its address. */
export const forgetRejection = () => {
  if (!acceptsPageIds()) {
    rejecting.add(window);
  }
  writeStorage("localStorage", resetKey, null);
  writeStorage("sessionStorage", resetKey, null);
};

/** Ignore IDs in the address from now on, if they cannot be removed from it. */
export const rejectPageIds = (cleanUrl?: CleanUrl) => {
  cleanPageAddress(cleanUrl);
  if (withoutPageIds(location.href) !== location.href) {
    const isStored = writeStorage("localStorage", resetKey, "true");
    if (!isStored) {
      writeStorage("sessionStorage", resetKey, "true");
    }
  }
};
