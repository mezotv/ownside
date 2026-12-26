import { cookieDomains } from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";
import { writeStorage } from "@ownside/core/storage";
import { fieldsOf } from "@ownside/core/values";

import { CookieStore, findCookieDomain } from "./cookie-store.js";
import { hasSharedSuffix } from "./domains.js";
import { queryParameters } from "./environment.js";
import type { AmplitudeOptions } from "./options.js";
import { readRemembered, storageKey } from "./settings.js";
import type { Remembered } from "./settings.js";
import { memoryStore, webStore } from "./stores.js";
import type { Store } from "./stores.js";

const legacyNumber = (text: string | undefined) => {
  const value = Number.parseInt(text ?? "", 32);
  return Number.isNaN(value) ? undefined : value;
};
const legacyText = (text: string | undefined) => {
  try {
    const bytes = Uint8Array.from(
      atob(text ?? ""),
      (character) => character.codePointAt(0) ?? 0
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes) || undefined;
  } catch {
    // Another tool wrote this cookie.
  }
};

const legacyKey = (apiKey: string) => `amp_${apiKey.slice(0, 6)}`;

/** Read the cookie of the first JavaScript SDK, which has six parts and no JSON. */
const readLegacy = async (
  apiKey: string,
  store: Store,
  shouldRemove: boolean
): Promise<Remembered> => {
  const key = legacyKey(apiKey);
  const raw = await store.getRaw(key);
  if (!raw) {
    return { optOut: false };
  }
  if (shouldRemove) {
    await store.remove(key);
  }
  const [deviceId, userId, optOut, sessionId, eventTime, eventId] =
    raw.split(".");
  return {
    deviceId,
    lastEventId: legacyNumber(eventId),
    lastEventTime: legacyNumber(eventTime),
    optOut: Boolean(optOut),
    sessionId: legacyNumber(sessionId),
    userId: legacyText(userId),
  };
};

const createIdentityStorage = async (
  options: AmplitudeOptions
): Promise<Store> => {
  const { cookieOptions = {}, identityStorage = "cookie" } = options;
  switch (identityStorage) {
    case "localStorage":
    case "sessionStorage": {
      return webStore(identityStorage);
    }
    case "none": {
      return memoryStore();
    }
    default: {
      const { upgrade: _, ...scope } = cookieOptions;
      const domain =
        cookieOptions.domain ??
        (await findCookieDomain(hasSharedSuffix(location.hostname)));
      return new CookieStore({
        expiration: 365,
        sameSite: "Lax",
        secure: false,
        ...scope,
        domain,
      });
    }
  }
};

/**
 * Delete the visitor and the given values at once. Earlier pages may have used
 * other options, so this covers both storages and every cookie domain. It does
 * not wait for the search for a domain, so a new grant cannot find or lose
 * anything.
 */
export const forgetIdentity = (
  apiKey: string,
  { cookieOptions = {} }: AmplitudeOptions,
  keys: string[]
) => {
  const names = [storageKey(apiKey), legacyKey(apiKey), ...keys];
  for (const name of names) {
    writeStorage("localStorage", name, null);
    writeStorage("sessionStorage", name, null);
  }
  const { upgrade: _, ...scope } = cookieOptions;
  const domains = new Set([
    "",
    ...cookieDomains(location.hostname).map((domain) => `.${domain}`),
    scope.domain ?? "",
  ]);
  for (const domain of domains) {
    const store = new CookieStore({ sameSite: "Lax", ...scope, domain });
    for (const name of names) {
      store.remove(name);
    }
  }
};

/** An identity that a link carries from another domain of the same site. */
export const readLinkIdentity = () => {
  const query = queryParameters();
  const expires = query.get("ampTimestamp");
  if (expires && !(Date.now() < Number(expires))) {
    return {};
  }
  const sessionId = Number(query.get("ampSessionId") ?? Number.NaN);
  return {
    deviceId: query.get("ampDeviceId") ?? query.get("deviceId"),
    sessionId: Number.isNaN(sessionId) ? undefined : sessionId,
  };
};

/** Find out who the visitor is from the options, the link and earlier visits. */
export const loadIdentity = async (
  apiKey: string,
  options: AmplitudeOptions
) => {
  const cookieStorage = await createIdentityStorage(options);
  const legacy = await readLegacy(
    apiKey,
    cookieStorage,
    options.cookieOptions?.upgrade ?? true
  );
  const known = readRemembered(
    fieldsOf(await cookieStorage.get(storageKey(apiKey)))
  );
  const remembered: Remembered = {
    debugLogsEnabled: known.debugLogsEnabled,
    deferredSessionId: known.deferredSessionId,
    deviceId:
      options.deviceId ??
      readLinkIdentity().deviceId ??
      known.deviceId ??
      legacy.deviceId ??
      randomId(),
    lastEventId: known.lastEventId ?? legacy.lastEventId,
    lastEventTime: known.lastEventTime ?? legacy.lastEventTime,
    optOut: options.optOut ?? known.optOut ?? legacy.optOut,
    pageCounter: known.pageCounter,
    sessionId: known.sessionId ?? legacy.sessionId,
    userId: options.userId ?? known.userId ?? legacy.userId,
  };
  return {
    cookieStorage,
    /** Who the last session belonged to. */
    previous: {
      deviceId: known.deviceId ?? legacy.deviceId,
      userId: known.userId ?? legacy.userId,
    },
    remembered,
  };
};
