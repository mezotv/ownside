import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";

import type { Environment } from "./environment.js";
import { kinds } from "./kinds.js";
import { dropParameter } from "./preview.js";
import { baseAddress, createScrubber } from "./scrub.js";
import type { Scrubber } from "./scrub.js";
import type { OrganizationSettings } from "./settings.js";
import { recordingTimestamp, recordingVersion } from "./version.js";
import { doctypeOf, layoutSize } from "./view.js";
import type { View } from "./view.js";

export const tabKey = "_fs_tab_id";
const readTabId = () => {
  const saved = readStorage("sessionStorage", tabKey);
  if (saved) {
    return saved;
  }
  const created = Math.floor(1e17 * Math.random()).toString(16);
  return writeStorage("sessionStorage", tabKey, created) ? created : undefined;
};

const forced = /(?<start>^\?|&)_fs_force_session=true(?<more>&|$)/u;
const readReplayFlags = (flags: string | undefined) => {
  if (!forced.test(location.search)) {
    return flags;
  }
  dropParameter(forced);
  return `${flags ?? ""},forceSession`;
};

/** What the service gets to know about the page before the recording starts. */
export const readPageFacts = (
  { replayFlags, snippetVersion, tabId }: Environment,
  organization: OrganizationSettings,
  view: View
) => {
  const flags = readReplayFlags(replayFlags);
  const { strictUrl, url } = createScrubber({ organization }, view);
  const { document, screen } = view;
  return {
    ...layoutSize(view),
    base: strictUrl(baseAddress(view)),
    doctype: doctypeOf(document),
    referrer: document.referrer && url(document.referrer),
    replayFlags: flags,
    screenHeight: screen.height,
    screenWidth: screen.width,
    snippetVersion,
    tabId: tabId ?? readTabId(),
    url: url(view.location.href),
  };
};
export type PageFacts = ReturnType<typeof readPageFacts>;

export interface PageAccount {
  appId: string | undefined;
  organization: string;
  pageId: string;
  preroll: number;
  preview: boolean;
  sessionId: string;
  sessionUid: string | undefined;
  /** The visitor of an earlier page. */
  userId: string;
}

/** The request that starts a recording. Fields without a value are left out. */
export const pageRequest = (
  facts: PageFacts,
  account: PageAccount
): Fields => ({
  /* oxlint-disable sort-keys -- Keep the order of the original. */
  OrgId: account.organization,
  UserId: account.userId,
  SessionId: account.sessionId,
  PageId: account.pageId,
  Url: facts.url,
  Base: facts.base,
  Width: facts.width,
  Height: facts.height,
  SessionUid: account.sessionUid,
  ScreenWidth: facts.screenWidth,
  ScreenHeight: facts.screenHeight,
  SnippetVersion: facts.snippetVersion,
  Referrer: facts.referrer,
  Preroll: account.preroll,
  Doctype: facts.doctype,
  CompiledVersion: recordingVersion,
  CompiledTimestamp: recordingTimestamp,
  AppId: account.appId,
  TabId: facts.tabId,
  PreviewMode: account.preview || undefined,
  SessionKeyHash: "",
  PageKeyHash: "",
  ReplayFlags: facts.replayFlags || undefined,
  /* oxlint-enable sort-keys */
});

/** The last event of each bundle, which describes the page again. */
export const pageMarker = (
  facts: PageFacts,
  account: PageAccount,
  reply: {
    appKeyHash: string;
    isNewSession: boolean;
    pageStart: number | undefined;
    preview: boolean;
  }
): Value[] => [
  facts.url,
  facts.base,
  facts.width,
  facts.height,
  facts.screenWidth,
  facts.screenHeight,
  facts.snippetVersion,
  facts.referrer,
  facts.doctype,
  null,
  account.userId,
  reply.pageStart,
  navigator.language || "en",
  navigator.userAgent,
  facts.tabId,
  reply.isNewSession,
  reply.preview,
  account.appId,
  reply.appKeyHash,
  recordingTimestamp,
  recordingVersion,
  "",
  "",
  account.sessionUid,
];

export const navigationType = ({ performance }: View) => {
  // The newer entries cannot be used, because the service expects this field's values.
  const { type } = performance.navigation;
  return ["navigate", "reload", "back_forward"][type] ?? "unknown";
};

/** The events that every recording begins with. A preview changes the address before them. */
export const firstEvents = (
  facts: PageFacts,
  view: View,
  consent: boolean,
  { strictUrl, url }: Scrubber
): [kind: number, args: Value[]][] => [
  [
    kinds.document,
    [strictUrl(baseAddress(view)), facts.doctype, facts.url, facts.referrer],
  ],
  [kinds.firstConsent, [consent, 1]],
  [kinds.firstNavigate, [url(view.location.href), navigationType(view)]],
  [kinds.source, ["default", undefined, "dom", undefined, false]],
];
