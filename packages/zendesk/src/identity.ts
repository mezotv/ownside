import type { Fields } from "@ownside/core/values";

import type { Store } from "./store.js";
import { createId } from "./wire.js";

export interface Identity {
  clientId: string;
  /** One value for each page view. */
  sessionId: string;
  /** Whether an earlier visit left a browser ID. */
  repeat: boolean;
  integrationId: string;
  describe: () => Fields;
}

/** Describe the browser as the messaging service expects it. */
const describeClient = (clientId: string, integrationId: string): Fields =>
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  ({
    platform: "web",
    id: clientId,
    integrationId,
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    info: {
      vendor: "zendesk",
      sdkVersion: "0.1",
      URL: location.host,
      userAgent: navigator.userAgent,
      referrer: document.referrer,
      browserLanguage: navigator.language,
      currentUrl: location.href,
      currentTitle: document.title,
    },
  });

export const createIdentity = (
  store: Store,
  integrationId: string,
  repeat: boolean
): Identity => {
  const clientId = store.readVisitor("clientId") ?? createId();
  store.writeVisitor("clientId", clientId);
  store.writeOwn("buid", clientId);
  return {
    clientId,
    describe: () => describeClient(clientId, integrationId),
    integrationId,
    repeat,
    sessionId: createId(),
  };
};
