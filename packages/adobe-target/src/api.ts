import type { Fields } from "@ownside/core/values";

import type { AdobeTargetConfig } from "./config.js";
import type { SetConsentOptions } from "./consent-command.js";
import type {
  ApplyResponseOptions,
  SendEventOptions,
} from "./data-collector.js";
import type { AppendIdentityOptions, GetIdentityOptions } from "./identity.js";
import type { mediaNames } from "./media-names.js";
import type { createMediaObjects } from "./media-objects.js";
import type { MediaTracker } from "./media-tracker.js";
import type { MediaEventOptions, MediaSessionOptions } from "./media.js";
import type { ApplyPropositionsOptions } from "./personalization.js";
import type {
  EvaluateRulesetsOptions,
  SubscribeRulesetItemsOptions,
} from "./rules-engine.js";

export interface DecisionResult {
  /** Offers that were requested by scope and not shown. */
  decisions?: Fields[];
  propositions?: Fields[];
}
export interface EventResult extends DecisionResult {
  destinations?: Fields[];
}
export interface IdentityResult {
  edge?: { regionId?: number };
  identity?: { CORE?: string | null; ECID?: string | null };
}
export interface LibraryInfo {
  commands: string[];
  components: string[];
  configs: Fields;
  version: string;
}
export type MediaAnalytics = typeof mediaNames &
  ReturnType<typeof createMediaObjects> & { getInstance: () => MediaTracker };

/** The options and result of every command. */
export interface Commands {
  appendIdentityToUrl: [AppendIdentityOptions, { url?: string }];
  applyPropositions: [ApplyPropositionsOptions, DecisionResult];
  applyResponse: [ApplyResponseOptions, EventResult];
  configure: [AdobeTargetConfig, Fields];
  createEventMergeId: [undefined, { eventMergeId?: string }];
  createMediaSession: [MediaSessionOptions, { sessionId?: string }];
  evaluateRulesets: [EvaluateRulesetsOptions | undefined, DecisionResult];
  getIdentity: [GetIdentityOptions | undefined, IdentityResult];
  getLibraryInfo: [undefined, { libraryInfo?: LibraryInfo }];
  getMediaAnalyticsTracker: [undefined, Partial<MediaAnalytics>];
  sendEvent: [SendEventOptions | undefined, EventResult];
  sendMediaEvent: [MediaEventOptions, Fields];
  sendPushSubscription: [undefined, Fields];
  setConsent: [SetConsentOptions, Fields];
  setDebug: [{ enabled: boolean }, Fields];
  subscribeRulesetItems: [
    SubscribeRulesetItemsOptions,
    { unsubscribe?: () => void },
  ];
}
export type CommandName = keyof Commands;
export type CommandArguments<Name extends CommandName> =
  undefined extends Commands[Name][0]
    ? [options?: Commands[Name][0]]
    : [options: Commands[Name][0]];
/** Run a command by its name. Without consent it does nothing. */
export type RunCommand = <Name extends CommandName>(
  name: Name,
  ...options: CommandArguments<Name>
) => Promise<Commands[Name][1]>;
