import { isCallable } from "@ownside/core/callable";

import { hubVersion } from "./endpoints.js";
import { BlockedByConsentError } from "./failures.js";
import type {
  ClientRef,
  GivenConsent,
  LiveIntentConfig,
  LiveIntentEvent,
  LiveIntentHub,
  RegisterCommand,
  ResolveParameters,
  ResolvedIdentity,
} from "./types.js";
import { isConfig, isContainer, plainEvent } from "./validation.js";

const givenConsent = (config: LiveIntentConfig): GivenConsent | undefined => {
  const {
    forcedPrivacyMode,
    gdprApplies = false,
    gdprConsent,
    gppApplicableSections: applicableSections = [],
    gppString,
    usPrivacyString,
  } = config;
  if (
    !forcedPrivacyMode &&
    [gdprConsent, gppString, usPrivacyString].every(
      (text) => text === undefined
    )
  ) {
    return;
  }
  return {
    forcedPrivacyMode: forcedPrivacyMode ?? false,
    ...(gdprConsent !== undefined && {
      gdpr: { consentString: gdprConsent, gdprApplies },
    }),
    ...(gppString !== undefined && {
      gpp: { applicableSections, consentString: gppString },
    }),
    ...(usPrivacyString !== undefined && {
      usPrivacy: { consentString: usPrivacyString },
    }),
  };
};
const partnerNames = (config: LiveIntentConfig) => {
  const names = config.identifiersToResolve ?? config.scrapingCookieNames ?? [];
  const list = Array.isArray(names) ? names : names.split(",");
  return new Set(list.map((name) => name.trim()));
};
const registration = (
  config: LiveIntentConfig,
  clientRef: ClientRef
): RegisterCommand => ({
  autoCollectSettings: { delay: config.defaultEventDelay },
  clientDetails: {
    collaborator: config.collaborator,
    name: config.wrapperName ?? "lc-bundle",
    version: hubVersion,
  },
  clientRef,
  collectSettings: { retries: config.ajaxRetries, timeout: config.ajaxTimeout },
  consent: givenConsent(config),
  emailExtractionSettings: config.emailExtraction,
  eventTriggeredCollectionSettings: config.eventTriggeredCollection,
  id5CollectionSettings: config.id5Collection,
  integration: {
    appId: config.appId,
    publisherId: config.identityResolutionConfig?.publisherId?.toString(),
    type: "application",
  },
  liveConnectSetup: config.liveConnectSetup,
  pageDependentSettings: config.pageDependentSettings,
  partnerCookies: partnerNames(config),
  pixelSyncSettings: { enabled: config.sync, euns: config.euns },
  resolveSettings: {
    identityPartner: config.identityResolutionConfig?.source,
  },
  type: "register_client",
  urlCollectionSettings: {
    mode: config.urlCollectionMode,
    queryParametersFilter: config.queryParametersFilter,
  },
});

export type Resolved = (identity: ResolvedIdentity) => void;
export type Failed = (error?: Error) => void;
export interface ConfigEvent {
  config: LiveIntentConfig;
}
const isConfigEvent = (
  event: ConfigEvent | LiveIntentEvent
): event is ConfigEvent => "config" in event;
const isFailed = (
  value: Failed | ResolveParameters | undefined
): value is Failed => isCallable(value);
const split = (
  second: Failed | ResolveParameters | undefined,
  third: ResolveParameters | undefined
): { failure?: Failed; parameters?: ResolveParameters | undefined } =>
  isFailed(second)
    ? { failure: second, parameters: third }
    : { parameters: second };

/** The object that pages know as `window.liQ`. It passes its work to a hub. */
export class StandardClient {
  config: LiveIntentConfig | undefined;
  ready = false;
  readonly version = hubVersion;
  private buffered: LiveIntentEvent[] = [];
  private clientRef: ClientRef | undefined;
  private readonly hub: () => LiveIntentHub;
  private readonly isAllowed: () => boolean;
  private nonId: Promise<string> | undefined;

  constructor(hub: () => LiveIntentHub, isAllowed: () => boolean) {
    this.hub = hub;
    this.isAllowed = isAllowed;
  }
  get length() {
    return this.hub().length;
  }
  /** Forget what earlier consent allowed. */
  reset() {
    this.buffered = [];
    this.nonId = undefined;
  }
  push(...events: (ConfigEvent | LiveIntentEvent)[]) {
    for (const event of events) {
      if (isContainer(event)) {
        this.accept(event);
      }
    }
    return this.length;
  }
  private log(name: string, message: string) {
    this.hub().push({ level: "error", message, name, type: "log" });
  }
  private accept(event: ConfigEvent | LiveIntentEvent) {
    if (isConfigEvent(event)) {
      this.configure(event.config);
    } else if (!this.isAllowed()) {
      // Events without consent are dropped, not kept for later.
    } else if (this.clientRef) {
      const sourceEvent = plainEvent(event);
      if (sourceEvent) {
        const { clientRef } = this;
        this.hub().push({ clientRef, sourceEvent, type: "collect" });
      } else {
        this.log("StandardClientInvalidEvent", "Invalid event received");
      }
    } else {
      this.buffered.push(event);
    }
  }
  private configure(config: LiveIntentConfig) {
    if (!isConfig(config)) {
      this.log("StandardClientInvalidConfig", "Invalid configuration received");
      return;
    }
    const { config: current } = this;
    if (!current) {
      this.config = config;
      this.clientRef = {};
      this.hub().push(registration(config, this.clientRef));
      this.push(...this.buffered.splice(0));
      this.ready = true;
      return;
    }
    if (
      current.appId !== config.appId ||
      current.wrapperName !== config.wrapperName
    ) {
      const mismatch = JSON.stringify(
        {
          appId: [current.appId, config.appId],
          wrapperName: [current.wrapperName, config.wrapperName],
        },
        ["appId", "wrapperName"]
      );
      this.log(
        "StandardClientConfigMismatch",
        `Additional mismatched configuration received: ${mismatch}`
      );
    }
  }
  private ask(failure: Failed | undefined, send: (ref: ClientRef) => void) {
    if (!this.isAllowed()) {
      failure?.(new BlockedByConsentError());
    } else if (this.clientRef) {
      send(this.clientRef);
    } else {
      this.log(
        "StandardClientEventBeforeConfig",
        "Cannot resolve before configuration is received"
      );
    }
  }
  resolve(
    success: Resolved,
    second?: Failed | ResolveParameters,
    third?: ResolveParameters
  ) {
    const { failure, parameters } = split(second, third);
    this.ask(failure, (clientRef) => {
      this.hub().push({
        additionalResolveParameters: parameters,
        clientRef,
        onFailure: failure,
        onSuccess: [{ callback: success, type: "callback" }],
        requestedAttributes:
          this.config?.identityResolutionConfig?.requestedAttributes ?? [],
        type: "resolve",
      });
    });
  }
  resolveNonId(
    success: (nonId: string) => void,
    second?: Failed | ResolveParameters,
    third?: ResolveParameters
  ) {
    const { failure, parameters } = split(second, third);
    this.ask(failure, (clientRef) => {
      if (!this.config?.plainNonId) {
        success("");
        return;
      }
      this.nonId ??= this.requestNonId(clientRef, parameters);
      this.answer(this.nonId, success, failure);
    });
  }
  private async answer(
    work: Promise<string>,
    success: (nonId: string) => void,
    failure: Failed | undefined
  ) {
    try {
      const nonId = await work;
      // An earlier callback may have withdrawn consent.
      if (this.nonId !== work) {
        throw new BlockedByConsentError();
      }
      success(nonId);
    } catch (error) {
      failure?.(error instanceof BlockedByConsentError ? error : undefined);
    }
  }
  private requestNonId(
    clientRef: ClientRef,
    parameters: ResolveParameters | undefined
  ) {
    const { promise, reject, resolve } = Promise.withResolvers<string>();
    this.hub().push({
      additionalResolveParameters: parameters,
      clientRef,
      onFailure: reject,
      onSuccess: resolve,
      type: "nonid",
    });
    return promise;
  }
}
