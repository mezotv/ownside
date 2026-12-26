import type { Fields } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { ConsentState } from "./consent.js";
import type { Edge } from "./edge.js";
import type { SdkEvent } from "./event.js";
import type {
  Contribution,
  Decision,
  EventDraft,
  PersonalizationOptions,
} from "./extension.js";
import type { Logger } from "./logger.js";
import type { Options } from "./options.js";
import type { ConfigOverrides } from "./requests.js";

export type SendOptions = Partial<
  Pick<
    EventDraft,
    | "advertising"
    | "decisionScopes"
    | "media"
    | "personalization"
    | "renderDecisions"
  >
> & { overrides?: ConfigOverrides | undefined };
export interface AnswerOptions {
  body: Fields;
  headers: Options;
  personalization?: PersonalizationOptions | undefined;
  renderDecisions: boolean;
}

/** Code in a personalized offer. It never runs unless the page handles it. */
export interface OfferScript {
  /** The text of an inline script. */
  code?: string;
  /** The element that received the offer, or the document of a message. */
  container: Element | Document;
  /** The address of a remote script. */
  src?: string;
}
/** Answers from identity partners, whose scripts this package does not load. */
export interface IdentityPartners {
  /** Return the ID5 identity for a partner number. */
  id5?: (partnerId: number) => Promise<string | null>;
  /** Return the RampID envelope of LiveRamp's Authenticated Traffic Solution. */
  rampId?: () => Promise<string | null>;
}
export interface PageHooks {
  identityPartners?: IdentityPartners | undefined;
  onOfferScript?: ((script: OfferScript) => Promise<void> | void) | undefined;
}

/** What a feature needs from the instance that it belongs to. */
export interface Runtime {
  apexDomain: string;
  /**
   * Do work that no command waits for, and report its failure. `flush` waits
   * for it unless `endless` says that it may never finish.
   */
  background: (
    operation: string,
    work: () => Promise<void> | void,
    options?: { endless?: boolean }
  ) => void;
  config: Config;
  consent: ConsentState;
  createEvent: () => SdkEvent;
  decide: (decision: Decision) => void;
  edge: Edge;
  logger: Logger;
  page: PageHooks;
  sendAnswer: (event: SdkEvent, answer: AnswerOptions) => Promise<Contribution>;
  sendEvent: (event: SdkEvent, options?: SendOptions) => Promise<Contribution>;
  signal: AbortSignal;
}
