import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { clickIds, clicksKey } from "./choices.js";
import type { Choices } from "./choices.js";
import {
  acceptsPageIds,
  cleanPageAddress,
  readPageIds,
  rejectPageIds,
} from "./page-ids.js";
import type { CleanUrl } from "./page-ids.js";
import { cookieAllows, hasOptedOut, isPermitted } from "./permission.js";
import type { PermissionOptions } from "./permission.js";

export const profileKey = "did_profile";
export const providerKey = "did_auth_profile";
const visitorKey = "did";
const sessionKey = "did_session";
const activityKey = "did_session_timestamp";
const startKey = "did_session_start";
const sentKey = "did_profile_sent";
const local = "localStorage";
const session = "sessionStorage";

const sessionTimeout = 30 * 60 * 1000;
const activityInterval = 1000;
const campaignParameters = [
  ...clickIds,
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
];

const newVisitorId = () => `anon_${randomId()}`;
const newSessionId = () => `sess_${randomId()}`;

export interface StoredProfile {
  automatic: boolean;
  id: string;
}
export const readProfile = (): StoredProfile | undefined => {
  const id = readStorage(local, profileKey);
  return id
    ? { automatic: readStorage(local, providerKey) === id, id }
    : undefined;
};

export interface VisitorHooks {
  /** Drop events and requests that have not been answered. */
  cancel: () => void;
  onForget: () => void;
  onResume: () => void;
  onSession: (isNewVisitor: boolean) => void;
}
export interface VisitorOptions extends PermissionOptions {
  choices: Choices;
  cleanUrl: CleanUrl | undefined;
  /** Remembers for all trackers of this page that consent was given. */
  page: { wasPermitted: boolean };
  stripParams: readonly string[];
}

/** Keep the anonymous visitor, their session and their campaign, while that is allowed. */
export const createVisitor = (
  options: VisitorOptions,
  isUsable: () => boolean,
  hooks: VisitorHooks
) => {
  const { choices, cleanUrl, page, stripParams } = options;
  let anonymousId: string | undefined;
  let sessionId: string | undefined;
  let parameters: Fields = {};
  let activeAt = 0;
  let savedAt = 0;
  let isForgotten = false;
  /** Consent is missing, but was not taken back, so stored data can stay. */
  let isUndecided = false;
  let isForgetting = false;
  let isStarting = false;
  let profileId: string | null = null;
  /** The user of the sign-in provider. They count as unconfirmed without a profile ID. */
  let providerId: string | undefined;

  const readParameters = () => {
    const search = new URLSearchParams(location.search);
    const stored = parseFields(readStorage(local, clicksKey)) ?? {};
    const kept: Fields = {};
    parameters = {};
    for (const name of campaignParameters) {
      if (!stripParams.includes(name)) {
        const isClick = clickIds.includes(name);
        const candidate = isClick ? textOf(stored[name]) : undefined;
        const saved =
          candidate && !choices.isForgotten(name, candidate)
            ? candidate
            : undefined;
        const value = search.get(name) ?? saved;
        const isUsed = value && !choices.isForgotten(name, value);
        if (isUsed) {
          parameters[name] = value;
        }
        if (isClick && (isUsed || saved)) {
          kept[name] = isUsed ? value : saved;
        }
      }
    }
    if (Object.keys(kept).length) {
      writeStorage(local, clicksKey, JSON.stringify(kept));
    }
  };

  const saveActivity = (now: number) => {
    writeStorage(session, activityKey, String(now));
    savedAt = now;
  };
  const beginSession = (now: number) => {
    sessionId = newSessionId();
    activeAt = now;
    writeStorage(session, sessionKey, sessionId);
    saveActivity(now);
    writeStorage(session, startKey, String(now));
  };
  const loadSession = (isNewVisitor: boolean) => {
    const now = Date.now();
    const stored = readStorage(session, sessionKey);
    const storedAt = Number(readStorage(session, activityKey));
    activeAt = now;
    savedAt = now;
    if (
      stored &&
      storedAt > 0 &&
      now >= storedAt &&
      now - storedAt < sessionTimeout
    ) {
      writeStorage(session, activityKey, String(now));
      return stored;
    }
    const linked = readPageIds();
    const isSameVisitor = linked.anonymousId
      ? linked.anonymousId === anonymousId
      : isNewVisitor;
    const isLinked = !stored && isSameVisitor && acceptsPageIds();
    let next = isLinked ? linked.sessionId : undefined;
    if (!next) {
      writeStorage(session, startKey, null);
      next = newSessionId();
    }
    writeStorage(session, sessionKey, next);
    writeStorage(session, activityKey, String(now));
    return next;
  };
  const load = () => {
    const stored = readStorage(local, visitorKey);
    anonymousId = stored || undefined;
    if (!anonymousId) {
      const linked = acceptsPageIds() ? readPageIds().anonymousId : undefined;
      anonymousId = linked ?? newVisitorId();
      writeStorage(local, visitorKey, anonymousId);
    }
    sessionId = loadSession(!stored);
    cleanPageAddress(cleanUrl);
    const profile = readProfile();
    providerId = profile?.automatic ? profile.id : providerId;
    profileId = profile && !profile.automatic ? profile.id : null;
    if (!readStorage(session, startKey)) {
      writeStorage(session, startKey, String(Date.now()));
    }
    readParameters();
    choices.report();
  };

  const forget = (search = new URLSearchParams(), report = true) => {
    if (isForgetting) {
      return;
    }
    const isFirst = !isForgotten;
    isForgetting = true;
    hooks.cancel();
    const known = { anonymousId, profileId: profileId ?? undefined };
    anonymousId = undefined;
    sessionId = undefined;
    profileId = null;
    providerId = undefined;
    parameters = {};
    isForgotten = true;
    isUndecided = false;
    rejectPageIds(cleanUrl);
    choices.forget(search, report ? known : undefined);
    if (isFirst && report) {
      choices.report();
    }
    isForgetting = false;
    hooks.onForget();
    if (isFirst) {
      window.dispatchEvent(
        new CustomEvent("databuddy:consent", { detail: "denied" })
      );
    }
  };
  /** Consent came back, so start again with a new visitor or the stored one. */
  const resume = () => {
    if (isStarting) {
      return;
    }
    isStarting = true;
    load();
    isForgotten = false;
    isUndecided = false;
    isStarting = false;
    hooks.onSession(true);
    hooks.onResume();
    window.dispatchEvent(
      new CustomEvent("databuddy:consent", { detail: "granted" })
    );
  };
  /** Check the visitor's choices, and follow them when they have changed. */
  const isAllowed = () => {
    if (isPermitted(options)) {
      page.wasPermitted = true;
      if ((isForgotten || isUndecided) && isUsable()) {
        resume();
      }
      return true;
    }
    const isRefusal =
      hasOptedOut() ||
      page.wasPermitted ||
      !cookieAllows(options.consentCookie);
    if (!isForgotten && isRefusal) {
      forget();
    } else {
      isUndecided = !isForgotten;
      hooks.cancel();
    }
    return false;
  };

  return {
    get anonymousId() {
      return anonymousId;
    },
    forget,
    isAllowed,
    get isForgotten() {
      return isForgotten;
    },
    load,
    /** Whether interactions may be measured. It notices a change of consent. */
    mayCapture() {
      const isGiven = isPermitted(options);
      if (isGiven === (isForgotten || isUndecided)) {
        isAllowed();
      }
      return isGiven;
    },
    get parameters() {
      return parameters;
    },
    set parameters(next: Fields) {
      parameters = next;
    },
    get profileId() {
      return profileId;
    },
    set profileId(id: string | null) {
      profileId = id;
    },
    get providerId() {
      return providerId;
    },
    set providerId(id: string | undefined) {
      providerId = id;
    },
    readParameters,
    /** Note activity, and begin another session after half an hour without any. */
    refresh(isActive = true) {
      if (!isUsable() || !sessionId) {
        return;
      }
      const now = Date.now();
      const hasEnded = now - activeAt >= sessionTimeout;
      const isUnsaved =
        isActive && (now - savedAt >= activityInterval || now < savedAt);
      if ((hasEnded || isUnsaved) && !isAllowed()) {
        return;
      }
      if (hasEnded) {
        beginSession(now);
        hooks.onSession(false);
      } else if (isActive) {
        activeAt = now;
        if (isUnsaved) {
          saveActivity(now);
        }
      }
    },
    /** Replace the visitor, or adopt the one that another tab has stored. */
    replace(isOtherTab: boolean) {
      anonymousId = undefined;
      sessionId = undefined;
      if (!isUsable() || !isAllowed()) {
        return;
      }
      const stored = isOtherTab ? readStorage(local, visitorKey) : null;
      anonymousId = stored ?? newVisitorId();
      if (!isOtherTab) {
        writeStorage(local, visitorKey, anonymousId);
      }
      beginSession(Date.now());
      hooks.onSession(true);
    },
    /** Whether Databuddy already knows this profile in this session. */
    get sentProfile() {
      return readStorage(session, sentKey);
    },
    set sentProfile(id: string | null) {
      writeStorage(session, sentKey, id);
    },
    get sessionId() {
      return sessionId;
    },
  };
};
export type Visitor = ReturnType<typeof createVisitor>;
