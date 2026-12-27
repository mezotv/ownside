import { later } from "@ownside/core/client";
import { whenParsed } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { isUsable, sessionBackend } from "./backends.js";
import { cookielessId, updateConfig } from "./config.js";
import { Consent } from "./consent.js";
import { forgetConversation } from "./conversation-state.js";
import { createEmitter } from "./emitter.js";
import { eventProperties, minimalProperties } from "./event-properties.js";
import type { PropertySource } from "./event-properties.js";
import { confirmFacebook, updateFacebook } from "./facebook.js";
import type { FacebookUpdate } from "./facebook.js";
import { FeatureFlags } from "./flags.js";
import type {
  CaptureDetails,
  CaptureOptions,
  Feature,
  Messages,
} from "./host.js";
import { createId, isUuid } from "./identifiers.js";
import { RateLimiter } from "./limiter.js";
import { createLogger, debugRequested } from "./logger.js";
import type { Logger } from "./logger.js";
import type { MetricDetails } from "./metrics.js";
import type {
  CaptureResult,
  Config,
  InitOptions,
  RequestReply,
  Transport,
} from "./options.js";
import { isBot, libraryProperties, pageUrl } from "./page-properties.js";
import { PageViews } from "./page-views.js";
import { Persistence } from "./persistence.js";
import { identityBound, stored } from "./property-names.js";
import { EventQueue } from "./queue.js";
import { storeBuffer } from "./replay-buffer.js";
import { createSender } from "./requests.js";
import type { Compression, PageRequest } from "./requests.js";
import { RetryQueue } from "./retries.js";
import { Router } from "./router.js";
import { ScrollTracker } from "./scroll.js";
import { forgetWindow, Session } from "./session.js";
import { loadSettings } from "./settings.js";
import { forgetSurveys, surveyPerson } from "./survey-state.js";
import {
  isBlank,
  isEmpty,
  isMissing,
  isNumber,
  isText,
  merge,
  parseJson,
  recordOf,
  textOf,
  textsOf,
  truncateText,
} from "./values.js";
import type { Properties } from "./values.js";
import { createVisit } from "./visit.js";
import type { Visit } from "./visit.js";

const reservedIds = new Set(["distinct_id", "distinctid", "undefined", "null"]);
/** Replay details stay on these events only, and at most once in 30 seconds on others. */
const replayDebugInterval = 30_000;
const quietEvents = new Set(["$feature_flag_called", "$$heatmap", "$snapshot"]);
const isInternalEvent = (event: string) =>
  event.startsWith("$") && !quietEvents.has(event);

/** Apply the last changes of the caller. It can still cancel the event. */
const settle = (built: Properties, details: CaptureDetails | undefined) => {
  for (const name of details?.omit ?? []) {
    Reflect.deleteProperty(built, name);
  }
  return details?.resolved?.(built) !== false;
};

/** Everything the client's features share: identity, storage, consent and delivery. */
export class Engine implements PropertySource {
  readonly config: Config;
  /** Whether a visitor who has not agreed is neither stored nor remembered. */
  forgetsRefusal: boolean;
  /** The page has not asked the visitor yet. Stored data is neither changed nor removed. */
  held: boolean;
  /** Whether that visitor has not agreed yet. The only record of it when nothing may be stored. */
  refused = false;
  readonly consent: Consent;
  readonly events = createEmitter<Messages>();
  readonly log: Logger;
  readonly router: Router;
  readonly scroll: ScrollTracker;
  readonly flags: FeatureFlags;
  readonly retries: RetryQueue;
  readonly #limiter: RateLimiter;
  readonly #queue: EventQueue;
  readonly #controller = new AbortController();
  readonly #sender: ReturnType<typeof createSender>;
  persistence: Persistence;
  sessionStore: Persistence;
  session: Session | undefined;
  views: PageViews;
  settings: Properties | undefined;
  features: Feature[] = [];
  /** Adjust or drop an event after `before_send`. */
  filters: ((event: CaptureResult) => CaptureResult | undefined)[] = [];
  describers: (() => Properties)[] = [];
  replayDetails: (() => Properties) | undefined;
  recordTiming:
    | ((name: string, value: number, details: MetricDetails) => void)
    | undefined;
  #compression: Compression | undefined;
  #endpoint = "/e/";
  #visit: Visit;
  #stopVisit: (() => void) | undefined;
  #sessionNames = new Set<string>();
  #sentSetOnce = false;
  #settingsRequested = false;
  #settingsPending: PromiseWithResolvers<void> | undefined;
  #settled = false;
  #replayDetailsSent = 0;
  #leaving = false;
  #warnedBot = false;
  #viewed = false;
  #viewWatch: AbortController | undefined;
  /** Stops consent checks while a reset replaces the visitor. */
  #replacing = false;
  /** Runs after another subdomain replaced the visitor. */
  onIdentityReplaced: (() => void) | undefined;

  constructor(config: Config, forgetsRefusal = false, isUndecided = false) {
    this.config = config;
    this.forgetsRefusal = forgetsRefusal;
    if (debugRequested()) {
      config.debug = true;
    }
    this.log = createLogger(() => this.config.debug);
    this.consent = new Consent(
      () => this.config,
      () => this.refused
    );
    this.router = new Router(() => this.config);
    this.scroll = new ScrollTracker(() => this.config, this.signal);
    this.views = this.#createViews();
    this.#compression = config.disable_compression ? undefined : "gzip-js";
    this.refused = forgetsRefusal && this.consent.optedOut;
    this.held = this.refused && isUndecided;
    if (this.refused && !this.held) {
      this.#eraseRecords();
    }
    const disabled = this.#storageDisabled;
    this.persistence = new Persistence(config, disabled, true, this.held);
    this.sessionStore = this.#createSessionStore(disabled);
    if (this.held) {
      this.#readHeld();
    }
    this.#sessionNames = new Set(
      textsOf(parseJson(readStorage("sessionStorage", this.#sessionNamesKey)))
    );
    this.persistence.register({
      $initialization_time: new Date().toISOString(),
    });
    this.#limiter = new RateLimiter({
      config: () => this.config,
      persistence: () => this.persistence,
      sessionId: () => this.session?.check(true).sessionId ?? "",
      warn: (message) =>
        this.capture(
          "$$client_ingestion_warning",
          { $$client_ingestion_warning_message: message },
          { skip_client_rate_limiting: true }
        ) !== undefined,
    });
    this.#sender = createSender({
      compression: () => this.#compression,
      config: () => this.config,
      isLimited: (batchKey) => this.#limiter.isBlocked(batchKey),
      onReply: (reply) => this.#onReply(reply),
      permitted: () => this.capturing,
    });
    this.retries = new RetryQueue({
      config: () => this.config,
      identity: () => {
        const session = this.session?.check(true);
        return (
          session && {
            $session_id: session.sessionId,
            $window_id: session.windowId,
            distinct_id: this.distinctId,
          }
        );
      },
      isHeld: () => this.held,
      mayStore: () =>
        this.capturing &&
        !this.persistence.disabled &&
        this.config.persistence !== "memory" &&
        !this.config.disable_session_recording &&
        !this.config.before_send,
      send: (request) => this.#sender.send(request),
    });
    this.#queue = new EventQueue(
      (request, transport) => this.retries.send(request, transport),
      config.request_queue_config?.flush_interval_ms
    );
    this.#visit = this.#createVisit();
    if (!this.consent.cookieless) {
      this.startSession();
    }
    this.#dropInvalidIdentity();
    this.flags = new FeatureFlags(this, {
      beforeFlags: () => this.#beforeFlags(),
      disabled: () => this.config.advanced_disable_flags || !this.capturing,
      initialProperties: () => this.#visit.initial(),
      measure: (...sample) => this.recordTiming?.(...sample),
    });
  }

  get signal() {
    return this.#controller.signal;
  }
  get distinctId() {
    const id = this.persistence.get(stored.distinctId);
    return isNumber(id) ? String(id) : (textOf(id) ?? "");
  }
  get deviceId() {
    const id = this.persistence.text(stored.deviceId);
    return id && !isBlank(id) ? id : undefined;
  }
  get groups() {
    return recordOf(this.persistence.get(stored.groups));
  }
  get identified() {
    return [this.persistence, this.sessionStore].some(
      (store) => store.get(stored.userState) === "identified"
    );
  }
  get hasValidId() {
    const id = this.persistence.get(stored.distinctId);
    if (isNumber(id)) {
      return Number.isFinite(id);
    }
    if (!isText(id) || isBlank(id)) {
      return false;
    }
    return id === cookielessId
      ? this.consent.cookieless
      : !reservedIds.has(id.toLowerCase());
  }
  get capturing() {
    if (this.#replacing) {
      return false;
    }
    const { cookieless_mode: mode } = this.config;
    if (mode === "always") {
      return !this.refused;
    }
    return mode === "on_reject"
      ? this.consent.rejected || !this.consent.optedOut
      : !this.consent.optedOut;
  }
  /** Whether a grant would change anything. */
  get isWaiting() {
    return (
      this.refused ||
      (this.config.cookieless_mode !== "always" &&
        this.consent.status !== "granted")
    );
  }
  get limited() {
    return this.#limiter.empty;
  }
  get retryCount() {
    return this.retries.length;
  }
  get sessionProperties(): Properties {
    return this.#visit.sessionProperties();
  }
  /** Whether events create or update a person profile. */
  get processesPerson() {
    const { person_profiles: profiles } = this.config;
    return (
      profiles !== "never" &&
      (profiles === "always" ||
        this.identified ||
        !isEmpty(this.groups) ||
        Boolean(this.persistence.get(stored.alias)) ||
        Boolean(this.persistence.get(stored.personProcessing)))
    );
  }
  /** Turn on person processing for a call that needs it. */
  requirePerson(name: string) {
    if (this.config.person_profiles === "never") {
      this.log.error(
        `${name} was ignored because person_profiles is set to "never".`
      );
      return false;
    }
    this.persistence.register({ [stored.personProcessing]: true });
    return true;
  }

  #createViews() {
    return new PageViews(
      this.scroll,
      () => !this.config.disable_scroll_properties
    );
  }
  #createVisit() {
    return createVisit(
      () => this.config,
      () => this.persistence,
      () => this.sessionStore
    );
  }
  get #storageDisabled() {
    const { cookieless_mode: mode, disable_persistence: disabled } =
      this.config;
    return (
      mode === "always" ||
      disabled ||
      (this.consent.optedOut &&
        (this.forgetsRefusal ||
          this.config.opt_out_persistence_by_default === true ||
          mode === "on_reject"))
    );
  }
  get #sharesStore() {
    const { persistence } = this.config;
    return persistence === "sessionStorage" || persistence === "memory";
  }
  #createSessionStore(disabled: boolean) {
    return this.#sharesStore
      ? this.persistence
      : new Persistence(
          { ...this.config, persistence: "sessionStorage" },
          disabled,
          false,
          this.held
        );
  }

  /** Continue with the stored visitor in memory, so that a grant finds them again. */
  #readHeld() {
    const { cookieless_mode: mode, disable_persistence: disabled } =
      this.config;
    if (mode === "always" || disabled) {
      return;
    }
    this.persistence.load(true);
    if (!this.#sharesStore) {
      this.sessionStore.load(true);
    }
  }
  /** End the wait for a decision. What is stored gives way to what memory holds. */
  release() {
    this.held = false;
    this.persistence.release();
    this.sessionStore.release();
  }

  startSession() {
    this.views = this.#createViews();
    this.#stopVisit?.();
    this.session?.dispose();
    this.session = new Session(this.config, this.persistence, () =>
      this.#limiter.flush()
    );
    const stopVisit = this.#visit.follow(this.session);
    const stopNames = this.session.onChange((_id, _windowId, change) => {
      if (
        change?.activityTimeout ||
        change?.sessionPastMaximumLength ||
        change?.crossTabAdoption
      ) {
        this.sessionStore.unregister(...this.#sessionNames);
        this.clearSessionNames();
      }
    });
    this.#stopVisit = () => {
      stopVisit();
      stopNames();
    };
    this.#notifySession();
  }
  #notifySession() {
    for (const feature of this.features) {
      feature.onSessionReplaced?.();
    }
  }
  dropSession() {
    this.#stopVisit?.();
    this.#stopVisit = undefined;
    this.session?.dispose();
    this.session = undefined;
    this.#notifySession();
  }

  get #sessionNamesKey() {
    return `ph_${this.config.persistence_name || this.config.token}_session_registered_properties`;
  }
  #saveSessionNames() {
    if (this.held || !isUsable(sessionBackend)) {
      return;
    }
    const keep =
      this.config.persistence !== "memory" &&
      !this.sessionStore.disabled &&
      this.#sessionNames.size > 0;
    writeStorage(
      "sessionStorage",
      this.#sessionNamesKey,
      keep ? JSON.stringify([...this.#sessionNames]) : null
    );
  }
  clearSessionNames() {
    this.#sessionNames.clear();
    this.#saveSessionNames();
  }
  registerForSession(values: Properties) {
    this.#adoptIdentity();
    this.sessionStore.register(values);
    for (const name of Object.keys(values)) {
      this.#sessionNames.add(name);
    }
    this.#saveSessionNames();
  }
  unregisterForSession(name: string) {
    this.sessionStore.unregister(name);
    this.#sessionNames.delete(name);
    this.#saveSessionNames();
  }

  #dropInvalidIdentity() {
    if (
      this.persistence.get(stored.distinctId) === undefined ||
      this.hasValidId
    ) {
      return;
    }
    this.persistence.syncCookie();
    if (!this.hasValidId) {
      this.persistence.unregister(
        ...identityBound,
        "$user_id",
        stored.groups,
        stored.groupProperties,
        stored.personProcessing,
        stored.alias
      );
    }
  }
  /** Give the visitor an anonymous ID unless one is stored. */
  ensureId() {
    if (this.consent.cookieless) {
      this.persistence.registerOnce(
        { $device_id: null, distinct_id: cookielessId },
        ""
      );
      return;
    }
    if (this.hasValidId) {
      return;
    }
    const id = this.config.get_device_id(createId());
    this.persistence.syncCookie();
    if (!this.hasValidId) {
      this.persistence.register({
        [stored.deviceId]: this.deviceId ?? id,
        [stored.distinctId]: id,
        [stored.userState]: "anonymous",
      });
    }
  }
  /** Explicit writes follow the current cookie, even after replacement or deletion. */
  prepareRegistration() {
    if (this.persistence.reconcileRegistration()) {
      this.ensureId();
      this.adoptReplacedIdentity();
    }
  }

  /** Follow a visitor that another subdomain changed. */
  #adoptIdentity(reload = true) {
    this.persistence.syncCookie();
    return this.adoptReplacedIdentity(reload);
  }
  adoptReplacedIdentity(reload = true) {
    if (!this.persistence.consumeIdentityChange()) {
      return false;
    }
    this.onIdentityReplaced?.();
    if (this.persistence.get(stored.userState) === "anonymous") {
      this.sessionStore.clear();
      this.clearSessionNames();
    }
    this.flags.onReset();
    if (reload) {
      this.flags.reloadFeatureFlags();
    }
    return true;
  }

  /** Create the features, then load settings and flags as soon as consent allows it. */
  start(features: Feature[]) {
    this.features = features;
    this.flags.start();
    if (!this.config.disable_scroll_properties) {
      this.scroll.start();
    }
    for (const feature of features) {
      feature.start?.();
    }
    this.#observePage();
  }
  /** Begin to deliver events. */
  open() {
    this.enableQueue();
    whenParsed(this.signal, () => this.enableQueue());
    if (this.config.capture_pageview) {
      later(this.signal, 1, () => {
        if (this.capturing) {
          this.captureFirstView();
        }
      });
    }
    this.load();
  }
  enableQueue() {
    if (this.capturing && this.config.request_batching) {
      this.#queue.enable();
    }
  }
  /** Load the project's settings once, or again when stored ones are too old. */
  load(again = false) {
    if (!this.capturing || (again && this.#settingsPending)) {
      return;
    }
    if (this.#settingsRequested && !again) {
      if (this.settings && this.settings.hasFeatureFlags !== false) {
        this.flags.ensureFlagsLoaded();
      }
      return;
    }
    if (this.config.advanced_disable_flags) {
      this.log.warn("Project settings are not loaded, as the page requested.");
      return;
    }
    this.#settingsRequested = true;
    const pending: PromiseWithResolvers<void> = Promise.withResolvers();
    this.#settingsPending = pending;
    loadSettings(this, (settings) => {
      if (pending !== this.#settingsPending) {
        return;
      }
      pending.resolve();
      this.#settingsPending = undefined;
      this.#settled = true;
      this.#applySettings(settings);
      if (
        settings?.hasFeatureFlags !== false &&
        !this.config.advanced_disable_feature_flags_on_first_load
      ) {
        this.flags.ensureFlagsLoaded();
      }
    });
  }
  #beforeFlags() {
    if (this.#settingsPending) {
      return [this.#settingsPending.promise];
    }
    return this.features.flatMap(({ beforeFlags }) =>
      beforeFlags ? [beforeFlags] : []
    );
  }
  #applySettings(settings: Properties | undefined) {
    this.settings = settings;
    this.#compression = undefined;
    if (settings) {
      const supported = textsOf(settings.supportedCompression);
      const known = (["gzip-js", "base64"] as const).find((name) =>
        supported.includes(name)
      );
      this.#compression = this.config.disable_compression ? undefined : known;
      const endpoint = textOf(recordOf(settings.analytics).endpoint);
      this.#endpoint = endpoint || this.#endpoint;
    }
    for (const feature of this.features) {
      feature.onSettings?.(settings);
    }
  }
  /** Bring a feature that was added later up to date. */
  add(feature: Feature) {
    this.features.push(feature);
    feature.start?.();
    if (this.#settled) {
      feature.onSettings?.(this.settings);
    }
  }
  remove(feature: Feature | undefined) {
    this.features = this.features.filter((item) => item !== feature);
    feature?.dispose?.();
  }

  #observePage() {
    const { signal } = this;
    window.addEventListener("beforeunload", () => this.#limiter.flush(), {
      signal,
    });
    window.addEventListener("pagehide", () => this.#onLeave(), { signal });
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        this.#leaving = false;
        if (persisted) {
          const id = this.distinctId;
          this.persistence.load();
          if (!this.adoptReplacedIdentity() && id !== this.distinctId) {
            this.flags.onReset();
            this.flags.reloadFeatureFlags();
          }
        }
        this.retries.resume();
      },
      { signal }
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.#queue.flush();
        }
      },
      { signal }
    );
  }
  #onLeave() {
    this.#leaving = true;
    const { capture_pageleave: leave, capture_pageview: view } = this.config;
    const reports =
      leave === true || (leave === "if_capture_pageview" && Boolean(view));
    const batches = this.config.request_batching;
    for (const feature of this.features) {
      feature.onUnload?.();
    }
    if (reports) {
      this.capture(
        "$pageleave",
        null,
        batches ? undefined : { transport: "sendBeacon" }
      );
    }
    for (const feature of this.features) {
      feature.onLeft?.();
    }
    this.#limiter.flush();
    if (batches) {
      this.#queue.unload();
      this.retries.unload();
    }
  }

  captureFirstView() {
    if (this.#viewed || this.signal.aborted) {
      return;
    }
    if (document.visibilityState === "visible") {
      this.#viewed = true;
      this.#viewWatch?.abort();
      this.capture(
        "$pageview",
        { title: document.title },
        { send_instantly: true }
      );
    } else if (!this.#viewWatch) {
      this.#viewWatch = new AbortController();
      document.addEventListener(
        "visibilitychange",
        () => this.captureFirstView(),
        { signal: AbortSignal.any([this.signal, this.#viewWatch.signal]) }
      );
    }
  }

  dynamicProperties() {
    return merge(
      this.flags.eventProperties,
      ...this.describers.map((describe) => describe())
    );
  }
  get #replayState(): Properties {
    return this.replayDetails?.() ?? {};
  }
  replayProperties(event: string) {
    const recent = Date.now() - this.#replayDetailsSent < replayDebugInterval;
    const details = this.#replayState;
    return isInternalEvent(event) && !recent
      ? details
      : Object.fromEntries(
          Object.entries(details).filter(([name]) =>
            /^\$recording_status$|^\$sdk_debug_(?:recording_script_not_loaded|replay_(?:url_trigger_status|event_trigger_status|linked_flag_trigger_status|rrweb_error|internal_buffer_length|flushed_size))$/u.test(
              name
            )
          )
        );
  }

  #isBlockedBot(event: string) {
    const bot =
      !this.config.opt_out_useragent_filter &&
      isBot(this.config.custom_blocked_useragents);
    if (bot && !this.config.__preview_capture_bot_pageviews) {
      if (!this.#warnedBot) {
        this.#warnedBot = true;
        this.log.problem(
          "Events are dropped because the browser looks automated. Set opt_out_useragent_filter to true to capture them."
        );
      }
      this.log.info(
        `"${event}" was dropped because the browser looks automated.`
      );
      return { blocked: true, bot };
    }
    return { blocked: false, bot };
  }

  setOnce(
    given: Properties | undefined,
    { always = false, remember = true } = {}
  ) {
    if (!this.processesPerson || (this.#sentSetOnce && !always)) {
      return given;
    }
    let values = merge(this.#visit.setOnce(), given);
    if (this.config.sanitize_properties) {
      values = this.config.sanitize_properties(values, "$set_once");
    }
    this.#sentSetOnce ||= remember;
    return isEmpty(values) ? undefined : values;
  }
  forgetSetOnce() {
    this.#sentSetOnce = false;
  }

  #facebook(result: CaptureResult, input: CaptureInput, fbclid?: string) {
    const { minimal, options, properties } = input;
    const inEvent = recordOf(properties.$set);
    const inOptions = options?.$set ?? {};
    const updates = updateFacebook(this.persistence, {
      fbclid,
      readsCookies:
        this.config.save_campaign_params && !this.consent.cookieless,
      set: { ...inEvent, ...inOptions },
      unset: [...textsOf(properties.$unset), ...(options?.$unset ?? [])],
    });
    for (const { kind, pending, value } of updates) {
      const given = kind.property in inEvent || kind.property in inOptions;
      if (
        result.properties.$process_person_profile === true &&
        pending &&
        !given &&
        !minimal
      ) {
        result.$set = { [kind.property]: value, ...result.$set };
      }
    }
    return updates;
  }

  /** Decide whether an event may be created now. */
  #admit(event: string, options: CaptureOptions | undefined) {
    if (this.signal.aborted || !this.capturing) {
      this.log.info(`"${event}" was not captured because capturing is off.`);
      return;
    }
    if (!isText(event)) {
      this.log.error("capture() needs an event name.");
      return;
    }
    this.reconcile();
    if (event === "$snapshot" && this.consent.cookieless) {
      return;
    }
    const { blocked, bot } = this.#isBlockedBot(event);
    if (blocked) {
      return;
    }
    const spent = options?.skip_client_rate_limiting
      ? undefined
      : this.#limiter.spend();
    if (spent?.limited) {
      this.log.problem("An event was dropped by the client rate limit.");
      return;
    }
    return { bot, remaining: spent?.remaining };
  }

  capture(
    event: string,
    properties?: Properties | null,
    options?: CaptureOptions,
    details?: CaptureDetails
  ): CaptureResult | undefined {
    const admitted = this.#admit(event, options);
    if (!admitted) {
      return;
    }
    const { bot, remaining } = admitted;
    const given = { ...properties };
    if (!isMissing(given.$current_url) && !isText(given.$current_url)) {
      Reflect.deleteProperty(given, "$current_url");
    }
    const built = this.#build(event, given, options, details);
    if (!built) {
      return;
    }
    const { facebook, result } = built;
    if (bot && event === "$pageview") {
      result.event = "$bot_pageview";
      result.properties.$browser_type = "bot";
    }
    if (remaining !== undefined) {
      result.properties.$lib_rate_limit_remaining_tokens = remaining;
    }
    const final = this.#finish(result, given, built.minimal, {
      details,
      options,
    });
    if (!final) {
      return;
    }
    this.#noteReplayDetails(event);
    const delivered = facebook.filter(
      ({ kind, pending, value }) =>
        pending &&
        (final.$set?.[kind.property] ??
          recordOf(final.properties.$set)[kind.property]) === value
    );
    this.events.emit("captured", final);
    this.#dispatch(final, options, delivered);
    this.flags.sendFlagCallsPendingCapture();
    return final;
  }

  #noteReplayDetails(event: string) {
    const now = Date.now();
    if (
      isInternalEvent(event) &&
      !isEmpty(this.#replayState) &&
      now - this.#replayDetailsSent >= replayDebugInterval
    ) {
      this.#replayDetailsSent = now;
    }
  }

  #build(
    event: string,
    given: Properties,
    options: CaptureOptions | undefined,
    details: CaptureDetails | undefined
  ) {
    this.#adoptIdentity();
    const campaign = this.#visit.capture();
    const now = new Date();
    const time = options?.timestamp ?? now;
    const uuid =
      options?.uuid && isUuid(options.uuid) ? options.uuid : createId();
    const built = details?.prepared
      ? { ...details.prepared }
      : eventProperties(this, { event, given, id: uuid, time });
    if (!settle(built, details)) {
      return;
    }
    const minimal =
      event === "$feature_flag_called" &&
      built.$feature_flag_has_experiment === false &&
      this.persistence.get(stored.flagsMinimal) === true;
    const result: CaptureResult = {
      event,
      properties: built,
      timestamp: time,
      uuid,
    };
    if (options?.$set && !minimal) {
      result.$set = options.$set;
    }
    const facebook = this.#facebook(
      result,
      { minimal, options, properties: given },
      textOf(campaign?.fbclid)
    );
    if (options?.timestamp !== undefined) {
      built.$event_time_override_provided = true;
      built.$event_time_override_system_time = now;
    }
    return { facebook, minimal, result };
  }

  #finish(
    built: CaptureResult,
    given: Properties,
    minimal: boolean,
    {
      details,
      options,
    }: {
      details: CaptureDetails | undefined;
      options: CaptureOptions | undefined;
    }
  ) {
    const { event } = built;
    let result = built;
    if (options?.$unset) {
      result.$unset = options.$unset;
    }
    const once = minimal
      ? undefined
      : this.setOnce(options?.$set_once, {
          always: event === "$identify",
          remember: event !== "$groupidentify",
        });
    if (once) {
      result.$set_once = once;
    }
    if (!options?._noTruncate) {
      result = this.#truncate(result);
    }
    if (minimal) {
      result.properties = minimalProperties(result.properties, details?.keep);
    }
    const survey = surveyPerson(event, given);
    if (survey) {
      result.$set = { ...result.$set, ...survey };
    }
    const person = { ...recordOf(result.properties.$set), ...result.$set };
    const known = recordOf(this.persistence.get(stored.personProperties));
    if (Object.entries(person).some(([name, item]) => known[name] !== item)) {
      this.flags.setPersonPropertiesForFlags(person);
    }
    const checked = this.#filter(result, details?.failed);
    if (!checked) {
      return;
    }
    checked.uuid = isUuid(checked.uuid) ? checked.uuid : createId();
    let final: CaptureResult | undefined = checked;
    for (const filter of this.filters) {
      final &&= filter(final);
    }
    return final;
  }
  #truncate(result: CaptureResult): CaptureResult {
    const { timestamp, ...rest } = result;
    const shortened = recordOf(
      truncateText(rest, this.config.properties_string_max_length)
    );
    // SAFETY: Shortening text keeps every field and its type.
    return { ...(shortened as CaptureResult), ...(timestamp && { timestamp }) };
  }
  /** Run the page's `before_send` functions. */
  #filter(result: CaptureResult, failed?: () => void) {
    const { before_send: given } = this.config;
    if (!given) {
      return result;
    }
    const required = Object.keys(result.properties).filter((name) =>
      ["token", "distinct_id"].includes(name)
    );
    let current: CaptureResult | null = result;
    for (const filter of Array.isArray(given) ? given : [given]) {
      try {
        current = filter(current);
      } catch (error) {
        this.log.error("A before_send function failed", String(error));
        failed?.();
        return;
      }
      if (!current) {
        this.log.info(`"${result.event}" was rejected by before_send.`);
        return;
      }
    }
    const { properties } = current;
    return required.some((name) => isMissing(properties?.[name]))
      ? undefined
      : current;
  }

  #requestFor(
    data: CaptureResult,
    options: CaptureOptions | undefined,
    facebook: readonly FacebookUpdate[]
  ) {
    const url = options?._url ?? this.router.url("api", this.#endpoint);
    const batchKey = options?._batchKey;
    const replay = batchKey === "recordings" || /\/s\/(?:\?|$)/u.test(url);
    const session = textOf(data.properties.$session_id);
    const windowId = textOf(data.properties.$window_id);
    const request: PageRequest = {
      batchKey,
      compression: "best",
      data,
      instant: options?.send_instantly === true,
      method: "POST",
      stamp: replay ? "body" : "batch",
      transport: options?.transport,
      url,
    };
    if (replay && session) {
      request.batchGroup = windowId ? `${session}-${windowId}` : session;
    }
    if (facebook.length > 0) {
      request.callbackOnDrop = true;
      request.callback = ({ statusCode }) => {
        if (statusCode >= 200 && statusCode < 300) {
          confirmFacebook(this.persistence, facebook);
        }
      };
    }
    return request;
  }
  #dispatch(
    data: CaptureResult,
    options: CaptureOptions | undefined,
    facebook: readonly FacebookUpdate[]
  ) {
    const request = this.#requestFor(data, options, facebook);
    if (
      this.config.request_batching &&
      !options?.send_instantly &&
      (!options || options._batchKey)
    ) {
      this.#queue.add(request);
      return;
    }
    const beacon: Transport | undefined =
      this.#leaving &&
      !request.transport &&
      !request.callback &&
      isEmpty(this.config.request_headers)
        ? "sendBeacon"
        : undefined;
    this.retries.send(request, beacon);
  }

  send(request: PageRequest) {
    this.#sender.send(request);
  }
  /** Send through the retry queue. */
  sendReliably(request: PageRequest) {
    this.retries.send(request);
  }
  #onReply(reply: RequestReply) {
    this.#limiter.read(reply);
    if (reply.statusCode >= 400 || reply.statusCode === 0) {
      this.config.on_request_error(reply);
    }
  }

  /** Follow a consent choice that another tab or the page's own code stored. */
  reconcile() {
    if (this.#replacing) {
      return;
    }
    const isCookielessId = this.distinctId === cookielessId;
    if (this.consent.cookieless) {
      if (this.config.cookieless_mode === "on_reject" && !isCookielessId) {
        this.applyConsent();
        this.enterCookieless?.();
      }
      return;
    }
    if (!isCookielessId) {
      return;
    }
    if (!this.#storageDisabled) {
      this.persistence.load(true);
    }
    if (!this.distinctId || this.distinctId === cookielessId) {
      const id = this.config.get_device_id(createId());
      this.persistence.register({
        [stored.deviceId]: id,
        [stored.distinctId]: id,
        [stored.userState]: "anonymous",
      });
    }
    this.applyConsent();
  }
  /** Continue with the visitor that another tab started after a new grant. */
  adoptVisitor() {
    if (!this.#storageDisabled) {
      this.persistence.load(true);
    }
    this.ensureId();
    if (!this.session) {
      this.startSession();
    }
  }
  /** Replaced by the client, because leaving a visitor behind needs a reset. */
  enterCookieless: (() => void) | undefined;
  replaceVisitor(task: () => void) {
    const previous = this.#replacing;
    this.#replacing = true;
    try {
      task();
    } finally {
      this.#replacing = previous;
    }
  }

  /** Start or stop storage and collection to match the visitor's choice. */
  applyConsent() {
    const disabled = this.#storageDisabled;
    if (this.consent.optedOut) {
      this.retries.dropReplay();
    } else if (disabled) {
      this.retries.forgetStored();
    }
    if (!this.capturing) {
      this.#limiter.dispose();
      this.#sender.cancel();
      this.#queue.clear();
      this.retries.clear();
      this.#settingsRequested = this.settings !== undefined;
      this.#settingsPending?.resolve();
      this.#settingsPending = undefined;
      this.flags.discard();
      for (const feature of this.features) {
        feature.discard?.();
      }
    }
    this.persistence.setDisabled(disabled);
    this.sessionStore.setDisabled(disabled);
    this.#saveSessionNames();
    if (this.forgetsRefusal) {
      this.session?.saveWindow();
    }
  }
  /** Remove what features and the session keep outside the client's own storage. */
  #eraseRecords() {
    const { config } = this;
    forgetWindow(config);
    storeBuffer(config.persistence_name, config.token);
    forgetConversation(config.token);
    forgetSurveys();
  }
  /** Forget a visitor who refused. */
  /** Drop the events of a visitor who refused, before others follow without an ID. */
  dropWaitingEvents() {
    this.#queue.clear();
    this.retries.dropVisitor();
  }
  forgetVisitor() {
    for (const feature of this.features) {
      feature.onRefused?.();
    }
    this.session?.renewWindow();
    this.#eraseRecords();
  }
  notifyOptions() {
    this.flags.onOptions();
    for (const feature of this.features) {
      feature.onOptions?.();
    }
  }
  configure(options: InitOptions) {
    updateConfig(this.config, options);
    if (
      options.disable_session_recording ||
      options.persistence === "memory" ||
      options.before_send
    ) {
      this.retries.forgetStored();
    }
    const disabled = this.#storageDisabled;
    if (this.#sharesStore && this.sessionStore !== this.persistence) {
      this.sessionStore.remove();
      this.sessionStore.dispose();
    }
    this.persistence.configure(this.config, disabled);
    if (this.#sharesStore) {
      this.sessionStore = this.persistence;
    } else if (this.sessionStore === this.persistence) {
      this.sessionStore = this.#createSessionStore(disabled);
    } else {
      this.sessionStore.configure(
        { ...this.config, persistence: "sessionStorage" },
        disabled
      );
    }
    if (options.debug !== undefined) {
      writeStorage("localStorage", "ph_debug", options.debug ? "true" : null);
    }
    this.notifyOptions();
    this.applyConsent();
  }

  describeEvent(event: string, properties: Properties = {}) {
    return eventProperties(this, {
      event,
      given: properties,
      passive: true,
      time: new Date(),
    });
  }
  get pageUrl() {
    return pageUrl(this.config);
  }
  readonly library = libraryProperties;

  /** Deliver waiting events without closing the client. */
  flush() {
    this.#queue.flush();
  }
  unload() {
    this.#limiter.flush();
    this.#queue.unload();
    this.retries.unload();
  }
  /** Stop everything. Requests that already started may finish if `finish` is set. */
  dispose(finish = false) {
    this.#settingsPending?.resolve();
    this.#settingsPending = undefined;
    this.#limiter.flush();
    for (const feature of this.features.toReversed()) {
      feature.dispose?.();
    }
    this.features = [];
    this.flags.dispose();
    this.#controller.abort();
    this.#viewWatch?.abort();
    this.#stopVisit?.();
    this.session?.dispose();
    this.#queue.clear();
    this.retries.clear();
    this.retries.unload();
    if (finish) {
      this.#sender.leave();
    } else {
      this.#sender.cancel();
    }
    this.sessionStore.dispose();
    this.persistence.dispose();
    this.events.clear();
  }
}

interface CaptureInput {
  minimal: boolean;
  options: CaptureOptions | undefined;
  properties: Properties;
}
