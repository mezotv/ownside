import type { Value } from "@ownside/core/values";

import type { Environment } from "./environment.js";
import type { PageIds } from "./server.js";

export interface Session extends PageIds {
  /** The account may open sessions from the page. */
  canLink: boolean;
}

/** The address of the replay, or of an advertisement for accounts without this feature. */
export const sessionUrl = (
  { hosts, organization }: Environment,
  session: Session | undefined,
  now = false
) => {
  if (!session) {
    return null;
  }
  if (!session.canLink) {
    return `https://${hosts.app}/opt/upgrade`;
  }
  const name = `${session.userId}:${session.sessionId}${now ? `:${Date.now()}` : ""}`;
  const type = session.version === "v2" ? "client-session" : "session";
  return `https://${hosts.app}/ui/${organization}/${type}/${encodeURIComponent(name)}`;
};

export const sessionName = (session: Session | undefined) =>
  session?.canLink ? `${session.userId}:${session.sessionId}` : null;

export const describeSession = (
  environment: Environment,
  session: Session | undefined,
  format: Value
): Value => {
  switch (format) {
    case "all": {
      return session
        ? {
            /* oxlint-disable sort-keys -- Keep the order of the original. */
            userId: session.userId,
            sessionId: session.sessionId,
            pageId: session.pageId,
            orgId: session.organization,
            /* oxlint-enable sort-keys */
          }
        : null;
    }
    case "id": {
      return sessionName(session);
    }
    case "url.now": {
      return sessionUrl(environment, session, true);
    }
    default: {
      return sessionUrl(environment, session);
    }
  }
};
