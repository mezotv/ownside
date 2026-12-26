import {
  cookieDomains,
  readCookie as getCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { readHints } from "@ownside/core/hints";
import { readStorage, writeStorage } from "@ownside/core/storage";

const consentKey = "oaiq_consent";
const uuid =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu;
const token = /^[\w-]{1,128}$/u;
const write = (name: string, value: string, days: number, hostOnly = false) => {
  const domains = hostOnly ? [] : cookieDomains(location.hostname);
  const secure = location.protocol === "https:";
  const flags = secure
    ? `Secure; SameSite=${hostOnly ? "Lax" : "None"}`
    : "SameSite=Lax";
  const attributes = `Path=/; Max-Age=${days * 86_400}; ${flags}`;
  for (const domain of [...domains, ""]) {
    const scope = domain ? `; Domain=${domain}` : "";
    writeCookie(name, encodeURIComponent(value), attributes + scope);
    if (days && getCookie(name) === value) {
      break;
    }
  }
};

export const denied = () =>
  getCookie("__oaiq_consent") === "false" ||
  readStorage("localStorage", consentKey) === "false";

export const persist = (grant: boolean) => {
  write("__oaiq_consent", String(grant), 30);
  writeStorage("localStorage", consentKey, String(grant));
};

const incomingClick = (explicit?: string) => {
  const click = explicit || new URLSearchParams(location.search).get("oppref");
  return click?.trim() ? click : undefined;
};
/** Whether the page already knows which ad opened it. */
export const namesClick = (explicit?: string) =>
  incomingClick(explicit) !== undefined;
export const storeClick = (click: string) => write("__oppref", click, 30);

export const identifiers = (pixelId: string, explicit?: string) => {
  const params = new URLSearchParams(location.search);
  let obref = getCookie("__obref");
  if (!obref || !uuid.test(obref)) {
    write("__obref", crypto.randomUUID(), 365);
    obref = getCookie("__obref");
  }
  const click = incomingClick(explicit);
  if (click) {
    storeClick(click);
  }
  let shopping: string | undefined;
  if (window.top === window && location.protocol === "https:") {
    const ref = params.get("oppcref");
    const stored = getCookie("__oppcref");
    if (ref && uuid.test(ref)) {
      shopping = ref;
      write("__oppcref", `${pixelId}:${ref}`, 30, true);
    } else if (stored?.startsWith(`${pixelId}:`)) {
      const value = stored.slice(pixelId.length + 1);
      if (uuid.test(value)) {
        shopping = value;
      }
    }
  }
  return {
    obref,
    oppref: click ?? getCookie("__oppref"),
    shopping,
  };
};

export const safeUrl = (address: string) => {
  if (!URL.canParse(address)) {
    return;
  }
  const url = new URL(address);
  if (url.protocol === "https:" || url.protocol === "http:") {
    return url.origin + url.pathname;
  }
  if (url.protocol === "file:") {
    return "file://";
  }
  if (address === "about:blank") {
    return address;
  }
};

interface TestSession {
  pixelId: string;
  testSessionId: string;
  expiresAtMs: number;
}
const sessionKey = "oaiq_test_session";
const visitKey = "oaiq_cs:";
const sessionLength = 1_800_000;
const validToken = (input: string) =>
  input === String(input) && token.test(input);
const savedSession = (now: number) => {
  try {
    const prior: TestSession | null = JSON.parse(
      readStorage("sessionStorage", sessionKey) ?? "null"
    );
    if (
      prior &&
      validToken(prior.pixelId) &&
      validToken(prior.testSessionId) &&
      Number.isFinite(prior.expiresAtMs) &&
      prior.expiresAtMs > 0 &&
      prior.expiresAtMs <= now + sessionLength
    ) {
      return prior;
    }
  } catch {
    // A damaged cache does not invalidate a fresh URL.
  }
  return null;
};
export const testSession = (pixelId: string) => {
  const query = new URLSearchParams(location.search);
  const ids = query.getAll("oaiq_test_session_id");
  const pixels = query.getAll("oaiq_test_pixel_id");
  const now = Date.now();
  let session = savedSession(now);
  if (ids.length || pixels.length) {
    const [id] = ids;
    const [target] = pixels;
    if (
      ids.length !== 1 ||
      pixels.length !== 1 ||
      !id ||
      !target ||
      !validToken(id) ||
      !validToken(target)
    ) {
      return null;
    }
    if (session?.testSessionId === id) {
      if (session.pixelId !== target) {
        return null;
      }
    } else {
      const identity = { pixelId: target, testSessionId: id };
      session = { ...identity, expiresAtMs: now + sessionLength };
      writeStorage("sessionStorage", sessionKey, JSON.stringify(session));
    }
  }
  return session?.pixelId === pixelId && session.expiresAtMs > now
    ? session
    : null;
};

export const firstVisit = (pixelId: string) => {
  try {
    const key = visitKey + pixelId;
    const previous = sessionStorage.getItem(key);
    sessionStorage.setItem(key, "g");
    return {
      first: previous !== "g" && previous !== "v",
      grant: previous !== "g" && previous !== "c",
    };
  } catch {
    return { first: true, grant: true };
  }
};
export const revoke = () => {
  write("__oppref", "", 0);
  write("__obref", "", 0);
  write("__oppcref", "", 0, true);
  writeStorage("sessionStorage", sessionKey, null);
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(visitKey)) {
        writeStorage("sessionStorage", key, null);
      }
    }
  } catch {
    // The browser may prohibit access to session storage.
  }
};
export const clientHints = async () => {
  const ua = await readHints([
    "platform",
    "platformVersion",
    "model",
    "fullVersionList",
  ]);
  if (ua) {
    return {
      full_version_list: ua.fullVersionList,
      model: ua.model || undefined,
      platform: ua.platform,
      platform_version: ua.platformVersion,
    };
  }
};
