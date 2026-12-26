import type { Fields } from "@ownside/core/values";

import type { AttributionKeeper } from "./attribution.js";
import type { ConsentKeeper } from "./consent.js";
import { build } from "./protocol.js";
import type { SessionKeeper } from "./session.js";
import { readSaved, readTab } from "./store.js";
import { browserDetails, pageStatus } from "./visit.js";
import type { VisitorKeeper } from "./visitor.js";
import type { Wire } from "./wire.js";

export interface Visit {
  attribution: AttributionKeeper;
  consent: ConsentKeeper;
  session: SessionKeeper;
  visitor: VisitorKeeper;
  wire: Wire;
}

/** What requests about forms say about the visit. */
export const formContext = ({
  attribution,
  consent,
  session,
  visitor,
  wire,
}: Visit): Fields => ({
  anonymousId: visitor.id,
  publicKey: wire.publicKey,
  sessionId: consent.state.analytics ? session.touch().id : session.id,
  ...attribution.current(),
  client_build: build,
  pageUrl: location.href,
  responseStatus: pageStatus(),
  ts: Date.now(),
  userAgent: navigator.userAgent,
  ...browserDetails(),
});

/** Where the visitor ID of a submission comes from. */
export const visitorSource = (
  { consent, visitor }: Visit,
  isLoaded: boolean
) => {
  if (!consent.state.analytics) {
    return "unpersisted";
  }
  const isSaved = [readTab("aid"), readSaved("aid")].includes(visitor.id);
  return isLoaded || !isSaved ? "analytics_provider" : "stored_aid";
};
