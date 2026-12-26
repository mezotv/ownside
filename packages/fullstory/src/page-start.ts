import { isText, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Environment } from "./environment.js";
import type { IdentityStore } from "./identity.js";
import { pageRequest, readPageFacts } from "./page-facts.js";
import type { PageAccount, PageFacts } from "./page-facts.js";
import type { Preview } from "./preview.js";
import { firstLayout } from "./schedule.js";
import type { Server } from "./server.js";
import type { Session } from "./session-link.js";
import { chooseSession, isUuid, settleSessionUid } from "./session.js";
import type { SessionChoice } from "./session.js";
import { organizationSettings, parseSettings } from "./settings.js";
import type { Settings } from "./settings.js";
import type { View } from "./view.js";

/** The service keeps a visitor whose page view it refuses for this reason. */
const knownVisitor = 8;

export interface StartOptions {
  environment: Environment;
  identity: IdentityStore;
  /** Another user signed in, so the visitor starts over. */
  isNewVisitor: boolean;
  preroll: number;
  preview: Preview;
  server: Server;
  settingsReply: Promise<Fields | undefined>;
  signal: AbortSignal;
  view: View;
}

export interface StartedPage {
  account: PageAccount;
  discardedUid: string | undefined;
  facts: PageFacts;
  pageStart: number | undefined;
  /** Why the visit did not continue. */
  reason: string | undefined;
  reply: Fields;
  session: Session;
  settings: Settings;
}

const givenId = (value: Fields[string], own: string) => {
  const given = textOf(value);
  return given && isUuid(given) ? given : own;
};

/** Accounts can let the browser choose the IDs, so that nothing waits for the service. */
const ownSession = (
  identity: IdentityStore,
  choice: SessionChoice,
  reply: Fields
) => {
  const userId = givenId(reply.UserUUID, choice.userId);
  const sessionId = givenId(reply.SessionUUID, choice.sessionId);
  identity.lastActivity = Date.now();
  identity.update({
    pageCount: choice.pageCount,
    sessionId,
    sessionStart: choice.startedAt,
    userId,
  });
  return {
    isNewSession: choice.isNew,
    pageId: givenId(reply.PageUUID, choice.pageId),
    pageStart: Date.now(),
    sessionId,
    userId,
    version: "v2",
  };
};

const serviceSession = (identity: IdentityStore, reply: Fields) => {
  const userId = textOf(reply.UserIntId) ?? "";
  const sessionId = textOf(reply.SessionIntId) ?? "";
  identity.update({ sessionId, userId });
  return {
    isNewSession: reply.IsNewSession === true,
    pageId: textOf(reply.PageIntId) ?? "",
    pageStart: numberOf(reply.PageStart),
    sessionId,
    userId,
    version: "v1",
  };
};

const keepVisitor = (
  identity: IdentityStore,
  environment: Environment,
  account: PageAccount,
  { cookie_domain: domain, reason_code: code, user_id: id }: Fields
) => {
  if (
    code === knownVisitor &&
    isText(id) &&
    isText(domain) &&
    id !== account.userId
  ) {
    identity.cookies.setDomain(environment.cookieDomain ?? domain);
    identity.update({ sessionId: "", userId: id });
  }
};

/** Ask the service for a page view. Without a result the page must not be recorded. */
export const startPage = async ({
  environment,
  identity,
  isNewVisitor,
  preroll,
  preview,
  server,
  settingsReply,
  signal,
  view,
}: StartOptions): Promise<StartedPage | undefined> => {
  let settings = await settingsReply;
  if (!settings || signal.aborted) {
    return undefined;
  }
  await firstLayout(view, signal);
  if (signal.aborted) {
    return undefined;
  }
  const { organization } = environment;
  const rules = organizationSettings(settings.OrgSettings);
  const facts = readPageFacts(environment, rules, view);
  const choice = chooseSession(identity, rules.maximumPagesPerSession);
  const { active, discarded } = settleSessionUid(
    identity,
    choice.isNew,
    environment.sessionUid
  );
  const wasPreview = preview.active;
  const account: PageAccount = {
    appId: identity.appId || undefined,
    organization,
    pageId: choice.pageId,
    preroll,
    preview: wasPreview,
    sessionId: choice.sessionId,
    sessionUid: active,
    userId: isNewVisitor ? "" : identity.current.userId,
  };
  const { fields, status } = await server.page(
    pageRequest(facts, account),
    signal
  );
  if (signal.aborted) {
    return undefined;
  }
  if (status !== 200 || !fields) {
    keepVisitor(identity, environment, account, fields ?? {});
    return undefined;
  }
  if (fields.PreviewMode && !wasPreview) {
    settings = await server.settings(organization, true, signal);
    if (!settings) {
      return undefined;
    }
  }
  const reply: Fields = { ...fields, ...settings };
  const parsed = parseSettings(reply);
  if (!parsed || signal.aborted) {
    return undefined;
  }
  const { flags } = parsed;
  identity.cookies.setDomain(
    environment.cookieDomain ?? textOf(reply.CookieDomain) ?? ""
  );
  const session = flags.UseClientSideId
    ? ownSession(identity, choice, reply)
    : serviceSession(identity, reply);
  return {
    account,
    discardedUid: discarded,
    facts,
    pageStart: session.pageStart,
    reason: flags.UseClientSideId ? choice.reason : undefined,
    reply,
    session: {
      ...session,
      canLink: flags.GetCurrentSession === true,
      organization,
    },
    settings: parsed,
  };
};
