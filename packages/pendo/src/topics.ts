import type { Fields } from "@ownside/core/values";

import type { ConsentState } from "./consent-tiers.js";
import type { GuideAction } from "./guide-nodes.js";
import type { Guide, Step } from "./guide-types.js";

/** An event before it is packed. The order of its fields is the order on the wire. */
export interface TrackedEvent extends Fields {
  account_id?: string | null | undefined;
  browser_time: number;
  eventProperties?: Fields | undefined;
  props: Fields;
  type: string;
  url: string;
  visitor_id?: string | undefined;
}
export interface IdentityChange {
  account_id?: string | null | undefined;
  old_account_id?: string | null | undefined;
  old_visitor_id?: string | undefined;
  visitor_id?: string | undefined;
  /** The page cleared the session, so nothing of the old visitor may remain. */
  wasCleared?: boolean;
}
export interface MetadataChange {
  /** The visitor's stored checksum differs, so the server does not know this yet. */
  hashChanged: boolean;
  options: Fields;
  /** It differs from what this page said before. */
  storeChanged: boolean;
}
/** A listener that answers false to one of the `before` topics stops what comes next. */
export interface StepTopics {
  beforeAdvance: Step;
  beforeDismiss: Step;
  beforeMount: Step;
  beforePrevious: Step;
  beforeSnooze: Step;
  beforeUnmount: Step;
  beforeUpdate: Step;
  mounted: Step;
  unmounted: Step;
  updated: Step;
}
export interface Topics extends StepTopics {
  appHidden: null;
  appUnloaded: null;
  /** A trusted click or other interaction, with the description of its element. */
  appUsage: { event?: Event | undefined; target: Fields };
  consentChanged: { options?: Fields; state?: ConsentState | undefined };
  eventCaptured: { event?: Event | undefined; tracked: TrackedEvent };
  identify: IdentityChange;
  metadata: MetadataChange;
  /** The server answered with the guides of this address. */
  deliverablesLoaded: null;
  /** An event of a guide, before it is sent. */
  guideEvent: TrackedEvent;
  /** The visitor used a button, link or field of a guide. */
  guideAction: { action: GuideAction; event: Event; step: Step };
  guidesFailed: null;
  guidesLoaded: { guides: Guide[] };
  ready: null;
  segmentFlagsError: string;
  segmentFlagsReady: Fields;
  segmentFlagsUpdated: string[];
  sessionChanged: null;
  tabChanged: null;
  urlChanged: null;
}
