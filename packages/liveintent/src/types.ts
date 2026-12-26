import type { Fields, Value } from "@ownside/core/values";

export type LiveIntentEvent = Fields;
export type ResolveParameters = Record<
  string,
  boolean | number | string | (boolean | number | string)[] | undefined
>;
/** Requested attributes by name, such as `uid2`, and the `unifiedId`. */
export type ResolvedIdentity = Record<string, string>;

export interface EmailExtraction {
  /** Elements whose value or markup holds an email address. */
  emailCssSelectors?: string[] | undefined;
  /** Patterns for query parameter names. */
  queryParameterRegexes?: string[] | undefined;
  /** Dotted paths of page globals, such as `account.email`. */
  windowPropertyPaths?: string[] | undefined;
}
export interface EventTriggeredCollection {
  onId5Change?: { enabled?: boolean | undefined } | undefined;
  pageEvents?:
    | { eventSourceCssSelector: string; eventType: string }[]
    | undefined;
}
/** Extra rules by host name pattern and then by path pattern. */
export type PageDependentSettings = Record<
  string,
  Record<
    string,
    {
      emailExtractionSettings?: EmailExtraction | undefined;
      eventTriggeredCollectionSettings?: EventTriggeredCollection | undefined;
    }
  >
>;
export interface Id5Collection {
  enabled?: boolean | undefined;
  /** Milliseconds between checks for the ID5 library. Defaults to 500. */
  pollingInterval?: number | undefined;
}
export type LiveConnectSetup =
  | { type: "first_party"; baseUrl: string }
  | { type: "third_party" };

/** The settings that LiveIntent keeps in `window.LI`. */
export interface LiveIntentConfig {
  /** Account ID, such as `a-00xx`. */
  appId?: string | undefined;
  ajaxRetries?: number | undefined;
  ajaxTimeout?: number | undefined;
  collaborator?: string | undefined;
  /** Milliseconds before an automatic page event. Defaults to 120. */
  defaultEventDelay?: number | undefined;
  emailExtraction?: EmailExtraction | undefined;
  /** Do not allow partner syncs that need user consent in the European Union. */
  euns?: boolean | undefined;
  eventTriggeredCollection?: EventTriggeredCollection | undefined;
  forcedPrivacyMode?: boolean | undefined;
  gdprApplies?: boolean | undefined;
  gdprConsent?: string | undefined;
  gppApplicableSections?: number[] | undefined;
  gppString?: string | undefined;
  id5Collection?: Id5Collection | undefined;
  /** Names of cookies or storage entries whose IDs are sent along. */
  identifiersToResolve?: string | string[] | undefined;
  identityResolutionConfig?:
    | {
        publisherId?: number | string | undefined;
        requestedAttributes?: string[] | undefined;
        source?: string | undefined;
      }
    | undefined;
  liveConnectSetup?: LiveConnectSetup | undefined;
  pageDependentSettings?: PageDependentSettings | undefined;
  /** Allow `resolveNonId`. */
  plainNonId?: boolean | undefined;
  queryParametersFilter?: string | undefined;
  scrapingCookieNames?: string | string[] | undefined;
  /** Open LiveIntent's partner sync page in a hidden frame. */
  sync?: boolean | undefined;
  urlCollectionMode?: "full" | "no_path" | undefined;
  usPrivacyString?: string | undefined;
  wrapperName?: string | undefined;
}

export interface GivenConsent {
  forcedPrivacyMode?: boolean | undefined;
  gdpr?:
    | { consentString: string; gdprApplies?: boolean | undefined }
    | undefined;
  gpp?: { applicableSections: number[]; consentString: string } | undefined;
  usPrivacy?: { consentString: string } | undefined;
}
export interface Integration {
  appId?: string | undefined;
  distributorId?: string | undefined;
  publisherId?: string | undefined;
  type: "application" | "custom" | "distributor";
}
/** Identifies a client of the hub. Only the object's identity matters. */
export type ClientRef = object;

/** The command that adds a client to `liQHub`. */
export interface RegisterCommand {
  autoCollectSettings?:
    | { delay?: number | undefined; enabled?: boolean | undefined }
    | undefined;
  clientDetails: {
    collaborator?: string | undefined;
    name: string;
    version: string;
  };
  clientRef: ClientRef;
  collectSettings?:
    | { retries?: number | undefined; timeout?: number | undefined }
    | undefined;
  consent?: GivenConsent | undefined;
  emailExtractionSettings?: EmailExtraction | undefined;
  eventTriggeredCollectionSettings?: EventTriggeredCollection | undefined;
  id5CollectionSettings?: Id5Collection | undefined;
  idCookieSettings?:
    | { type: "generated" }
    | { key: string; source: "cookie" | "local_storage"; type: "provided" }
    | undefined;
  integration: Integration;
  liveConnectSetup?: LiveConnectSetup | undefined;
  pageDependentSettings?: PageDependentSettings | undefined;
  partnerCookies?: Set<string> | undefined;
  pixelSyncSettings?:
    | {
        enabled?: boolean | undefined;
        euns?: boolean | undefined;
        pixelTimeout?: number | undefined;
      }
    | undefined;
  resolveSettings?:
    | { identityPartner?: string | undefined; timeout?: number | undefined }
    | undefined;
  type: "register_client";
  urlCollectionSettings?:
    | {
        mode?: "full" | "no_path" | undefined;
        queryParametersFilter?: string | undefined;
      }
    | undefined;
}
export type ResolveAction =
  | { type: "callback"; callback: (identity: ResolvedIdentity) => void }
  | {
      type: "write_to_cookie";
      domain?: string | undefined;
      sameSite?: "lax" | "none" | "strict" | undefined;
      targetKey: string;
    }
  | { type: "write_to_local_storage"; targetKey: string };

export interface ResolveCommand {
  additionalResolveParameters?: ResolveParameters | undefined;
  clientRef: ClientRef;
  onFailure?: ((error: Error) => void) | undefined;
  onSuccess: ResolveAction[];
  requestedAttributes?: string[] | undefined;
  type: "resolve";
}
export interface NonIdCommand {
  additionalResolveParameters?: ResolveParameters | undefined;
  clientRef: ClientRef;
  onFailure?: ((error: Error) => void) | undefined;
  onSuccess: (nonId: string) => void;
  type: "nonid";
}
export interface CollectCommand {
  clientRef: ClientRef;
  sourceEvent: LiveIntentEvent;
  type: "collect";
}
export interface LogCommand {
  cause?: Error | undefined;
  context?: Record<string, Value> | undefined;
  level: "debug" | "error" | "info" | "warn";
  message: string;
  name?: string | undefined;
  type: "log";
}
export interface HubEntry {
  error?: Error;
  level: LogCommand["level"];
  message: string;
  timestamp: Date;
}
export interface HubState {
  hasAutoCollected: () => boolean;
  hasSyncContainerFired: () => boolean;
}
export interface DebugCommand {
  onEvents?: ((entries: HubEntry[]) => void) | undefined;
  onHub?: ((hub: HubState) => void) | undefined;
  type: "debug";
}
export type HubCommand =
  | CollectCommand
  | DebugCommand
  | LogCommand
  | NonIdCommand
  | RegisterCommand
  | ResolveCommand;
export interface LiveIntentHub {
  readonly length: number;
  push: (...commands: HubCommand[]) => number;
}
