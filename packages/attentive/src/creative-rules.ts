import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";

import { halfHour, inSeconds } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";

export const knownEmailName = "__attentive_email_creativeFilter";
const fromMessageName = "__attentive_iss";

interface EmailTools extends Window {
  _learnq?: { isIdentified?: () => boolean };
  bouncex?: { var?: unknown; vars?: { email_submitted_attentive?: unknown } };
}
// SAFETY: Every member is optional and is checked before use.
const tools = () => window as EmailTools;
const emailTools = {
  bouncex: {
    knows: () => Boolean(tools().bouncex?.vars?.email_submitted_attentive),
    ready: () => Boolean(tools().bouncex?.var),
  },
  klaviyo: {
    knows() {
      const queue = tools()._learnq;
      return Boolean(
        isCallable(queue?.isIdentified) && queue?.isIdentified?.()
      );
    },
    ready: () => Boolean(tools()._learnq?.isIdentified),
  },
};
export const emailTool = ({ esms = "" }: AttentiveSettings) =>
  esms === "klaviyo" || esms === "bouncex" ? emailTools[esms] : undefined;

/** Ask the account's email tool whether it knows the visitor, for three seconds. */
const askEmailTool = (
  settings: AttentiveSettings,
  cookies: Cookies,
  signal: AbortSignal
) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const tool = emailTool(settings);
  if (!tool) {
    resolve(null);
    return promise;
  }
  const done = new AbortController();
  const active = AbortSignal.any([signal, done.signal]);
  const finish = () => {
    done.abort();
    resolve(null);
  };
  every(active, 200, () => {
    if (tool.ready()) {
      cookies.set(knownEmailName, String(tool.knows()), halfHour());
      finish();
    }
  });
  later(active, 3000, finish);
  return promise;
};

const awaitThirdParty = (
  rule: AttentiveSiteRules["SHOULD_DELAY_OVERLAY_THIRDPARTY"],
  signal: AbortSignal
) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  if (!rule || rule.thirdPartyVariable()) {
    resolve(null);
    return promise;
  }
  const stop = every(signal, rule.timeout || 1000, () => {
    if (rule.thirdPartyVariable()) {
      stop();
      resolve(null);
    }
  });
  return promise;
};

/** Visitors who come from an Attentive message are subscribers already. */
const comesFromMessage = (cookies: Cookies) => {
  if (readCookie(fromMessageName)) {
    return true;
  }
  if (location.search.includes("externalId=")) {
    cookies.set(fromMessageName, "true", halfHour());
    return true;
  }
  return false;
};

const isBlocked = (rules: AttentiveSiteRules, cookies: Cookies) => {
  const { DISALLOWED_COOKIES: disallowed, REQUIRED_COOKIE: required } = rules;
  if (!rules.ENABLE_SUBSCRIBER_CREATIVES && comesFromMessage(cookies)) {
    return true;
  }
  if (required?.some((name) => !document.cookie.includes(name))) {
    return true;
  }
  if (disallowed) {
    const value = readCookie(disallowed.key);
    const blocked =
      disallowed.value === undefined
        ? value !== undefined
        : value === disallowed.value;
    if (blocked) {
      return true;
    }
  }
  const usesBounceX =
    window.innerWidth >= 760
      ? rules.BOUNCE_X_DESKTOP_CUSTOMER
      : rules.BOUNCE_X_CUSTOMER;
  return Boolean(
    rules.DISALLOWED_PROPERTIES?.() ||
    (rules.SHOULD_BLOCK_PWA_DISPLAY_MODE &&
      window.matchMedia("(display-mode: standalone)").matches) ||
    (usesBounceX && !readCookie("__attentive_id"))
  );
};

/** Decide whether a creative may appear, once the tools it depends on are ready. */
export const decideDisplay = async (
  rules: AttentiveSiteRules,
  settings: AttentiveSettings,
  cookies: Cookies,
  hidden: () => boolean,
  signal: AbortSignal
): Promise<"hidden" | "no" | "yes"> => {
  await Promise.all([
    askEmailTool(settings, cookies, signal),
    awaitThirdParty(rules.SHOULD_DELAY_OVERLAY_THIRDPARTY, signal),
  ]);
  if (settings.lt === "1") {
    return "no";
  }
  if (settings.lt === "2") {
    return hidden() ? "no" : "hidden";
  }
  return isBlocked(rules, cookies) ? "no" : "yes";
};

/** Set the cookies that the account's rules ask for at the start. */
export const applyCookieRules = (
  rules: AttentiveSiteRules,
  cookies: Cookies
) => {
  const {
    DISALLOWED_COOKIES: disallowed,
    SET_CREATIVE_FILTER_SESSION_COOKIE: filter,
    SET_GENERIC_COOKIE: generic,
  } = rules;
  const value = generic?.getCookieValue();
  if (generic && value !== undefined) {
    cookies.set(
      generic.cookieKey,
      value,
      inSeconds(generic.cookiePersistTimeInSeconds)
    );
  }
  if (rules.SHOULD_BLOCK_WITH_COOKIES && disallowed) {
    cookies.set(disallowed.key, disallowed.value ?? "true", halfHour());
  }
  const chosen = filter?.getCookieValue();
  if (chosen !== undefined) {
    cookies.set(
      filter?.cookieKey || "__attentive_creativeFilter",
      chosen,
      halfHour()
    );
  }
};
