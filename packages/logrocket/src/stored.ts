import { cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { getCookie, removeCookie, setCookie } from "./cookies.js";
import {
  arrayOf,
  guarded,
  isBoolean,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { SessionInfo } from "./session.js";

const sessionKey = "_lr5_";
const pageKey = "_lr_dat_";
const networkKey = "_lr_net_";
/** Half an hour, in days. */
const cookieLifetime = 1 / 48;

const parse = (text: string | null | undefined) =>
  text ? guarded((): Item => JSON.parse(text)) : undefined;
const readSessionText = () =>
  readStorage("sessionStorage", sessionKey) || getCookie(sessionKey);

export interface StoredPage {
  /** Undefined when the page did not store events, or another page did. */
  page: Items | undefined;
  session: Items;
}
/** Read what the previous page of this tab stored when it was unloaded. */
export const readStored = (appID: string, isFrame: boolean) => {
  const session = parse(readSessionText());
  if (!isItems(session)) {
    return { isForeign: undefined, stored: undefined };
  }
  if (session.appID !== appID || (isFrame && session.isParent === true)) {
    return { isForeign: true, stored: undefined };
  }
  const page = parse(readStorage("sessionStorage", pageKey));
  const stored: StoredPage = {
    page: isItems(page) ? page : undefined,
    session,
  };
  return { isForeign: false, stored };
};
export const hasStored = () =>
  Boolean(readStorage("sessionStorage", sessionKey));
export const removeStored = () => {
  if (cookieEntries().some(([name]) => name === sessionKey)) {
    removeCookie(sessionKey);
  }
  for (const key of [sessionKey, pageKey, networkKey]) {
    writeStorage("sessionStorage", key, null);
  }
};

/** Remove the session, the anonymous visitor ID and the state of guides. */
export const forgetVisitor = (appID: string) => {
  removeStored();
  writeStorage("localStorage", "_lr_id_", null);
  guarded(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`_lr_misc_${appID}_`)) {
        localStorage.removeItem(key);
      }
    }
  });
};

/** The body sources that a page of the same session and tab left behind. */
export const readBodySources = (unloadID: Item, info: SessionInfo) => {
  const stored = parse(readStorage("sessionStorage", networkKey));
  const isUsable =
    isItems(stored) &&
    stored.unloadID === unloadID &&
    stored.recordingID === info.recordingID &&
    stored.sessionID === info.sessionID &&
    stored.tabID === info.tabID;
  return isUsable
    ? arrayOf(stored.sources).flatMap((entry) => {
        const [key, seqID] = arrayOf(entry);
        return isString(key) &&
          isNumeric(seqID) &&
          Number.isInteger(seqID) &&
          seqID >= 0
          ? [{ key, seqID }]
          : [];
      })
    : undefined;
};

/** Continue the session that a stored page describes. */
export const restoreInfo = (info: SessionInfo, stored: Items) => {
  const number = (name: string, fallback: number) =>
    numericOf(stored[name]) ?? fallback;
  const seqID = number("seqID", 0);
  const startTime = number("startTime", info.startTime);
  const statuses: SessionInfo["recordingStatuses"] = {};
  for (const [recordingID, sessions] of Object.entries(
    itemsOf(stored.recordingStatusesNested)
  )) {
    statuses[recordingID] = Object.fromEntries(
      Object.entries(itemsOf(sessions)).filter(
        (entry): entry is [string, boolean] => isBoolean(entry[1])
      )
    );
  }
  Object.assign(info, {
    allowedBytes: number("perTabByteLimit", 0),
    capturedBytes: number("capturedTabBytes", 0),
    iframeID: numericOf(stored.iframeNodeID),
    lookbackEnabled: isBoolean(stored.lookbackEnabled)
      ? stored.lookbackEnabled
      : undefined,
    lookbackLoopCount: number("lookbackLoopCount", 0),
    originalStartTime: number("originalStartTime", 0) || startTime,
    recordingConditionThreshold: numericOf(stored.recordingConditionThreshold),
    recordingID: stringOf(stored.recordingID) ?? info.recordingID,
    recordingStatuses: statuses,
    seenSeqID: seqID,
    sentSeqID: seqID,
    seqID,
    sessionID: number("sessionID", 0),
    startTime,
    tabID: stringOf(stored.tabID) ?? info.tabID,
    threadID: number("threadID", 0) + 1,
    triggeredSessions: arrayOf(stored.triggeredSessions).filter(isNumeric),
    webViewID: numericOf(stored.webViewID),
  });
};

const text = (value: Items) => JSON.stringify(value);
interface StoredParts {
  network: Items | undefined;
  /** Triggers and guides, which are left out when they need too much space. */
  optional: Items;
  page: Items;
  session: Items;
}
/** Keep the session and unsent events for the next page of this tab. */
export const writeStored = ({
  network,
  optional,
  page,
  session,
}: StoredParts) => {
  const described = text(session);
  if (!writeStorage("sessionStorage", sessionKey, described)) {
    setCookie(sessionKey, described, { days: cookieLifetime });
  }
  if (
    !writeStorage("sessionStorage", pageKey, text({ ...page, ...optional }))
  ) {
    writeStorage("sessionStorage", pageKey, text(page));
  }
  writeStorage(
    "sessionStorage",
    networkKey,
    network && arrayOf(member(network, "sources")).length > 0
      ? text(network)
      : null
  );
};
