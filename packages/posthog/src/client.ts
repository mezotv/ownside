import { quietly } from "@ownside/core/async";
import { accountClaims } from "@ownside/events/accounts";

import {
  cookielessId,
  createConfig,
  forgetProof,
  libraryVersion,
} from "./config.js";
import { Consent } from "./consent.js";
import type { Conversations } from "./conversations.js";
import { Engine } from "./engine.js";
import type { Exceptions } from "./exceptions.js";
import { createFeatures } from "./features.js";
import type { FlagValue, FlagValues } from "./flag-records.js";
import type {
  EarlyAccessListener,
  FlagListener,
  FlagLookup,
  FlagOverrides,
} from "./flags.js";
import type { CaptureOptions } from "./host.js";
import { Identity } from "./identity.js";
import type { ResetOptions } from "./identity.js";
import type { Logs } from "./logs.js";
import type { MetricDetails, Metrics } from "./metrics.js";
import type {
  CaptureResult,
  Config,
  ExceptionOptions,
  InitOptions,
  LogLevel,
  LogRecord,
} from "./options.js";
import { stored } from "./property-names.js";
import { runCalls } from "./queue-stub.js";
import type { Entry } from "./queue-stub.js";
import type { Override } from "./replay-start.js";
import type { Replay } from "./replay.js";
import { connectSegment } from "./segment.js";
import { createSentryProcessor } from "./sentry.js";
import type { SentryOptions } from "./sentry.js";
import type { SessionListener } from "./session.js";
import type { DisplayOptions } from "./survey-display.js";
import { notLoaded } from "./survey-list.js";
import type { SurveyListener } from "./survey-list.js";
import type { Surveys, SurveyVisibility } from "./surveys.js";
import { announceDecision, followDecisions } from "./tabs.js";
import type { Thrown } from "./thrown.js";
import { isText, numberOf, recordOf } from "./values.js";
import type { Properties, Value } from "./values.js";

export interface OptInOptions {
  /** Event that records the choice. Null or false sends none. */
  captureEventName?: string | false | null;
  captureProperties?: Properties;
}
export interface ReplayUrlOptions {
  withTimestamp?: boolean;
  timestampLookBack?: number;
}
/** Conditions for session replay that a call can skip. */
export interface ReplayStart {
  sampling?: boolean;
  linked_flag?: boolean;
  url_trigger?: boolean;
  event_trigger?: boolean;
}
const skipAll: ReplayStart = {
  event_trigger: true,
  linked_flag: true,
  sampling: true,
  url_trigger: true,
};
export interface PublicMessages {
  eventCaptured: CaptureResult;
  featureFlagsReloading: true;
}
type PersonListener = (reply: Properties) => void;

const nothing = () => {
  // There is nothing to undo.
};

interface HintedNavigator extends Navigator {
  userAgentData?: {
    getHighEntropyValues: (names: string[]) => Promise<{ model?: string }>;
  };
}
/** Mark visitors on development hosts, so that projects can filter them. */
const markInternalUser = (
  { config }: Engine,
  identity: Identity,
  { hostname } = location
) => {
  const { internal_or_test_user_hostname: pattern } = config;
  if (!pattern || !hostname) {
    return;
  }
  const matches =
    pattern instanceof RegExp ? pattern.test(hostname) : hostname === pattern;
  if (matches) {
    identity.setInternalOrTestUser();
  }
};
const readDevice = (engine: Engine, nav: HintedNavigator = navigator) => {
  if (engine.config.disableDeviceModel || !nav.userAgentData) {
    return;
  }
  const read = async () => {
    const hints = await nav.userAgentData?.getHighEntropyValues(["model"]);
    if (hints?.model && !engine.signal.aborted) {
      engine.persistence.register({ [stored.deviceModel]: hints.model });
    }
  };
  quietly(read());
};
/** Replace a visitor who refused with one shared ID that identifies nobody. */
const enterCookieless = (engine: Engine, identity: Identity) => {
  if (engine.distinctId !== cookielessId) {
    if (engine.forgetsRefusal) {
      engine.dropWaitingEvents();
    }
    identity.reset({ resetDeviceID: true }, true);
  }
  engine.persistence.register({
    [stored.deviceId]: null,
    [stored.distinctId]: cookielessId,
  });
  engine.dropSession();
  if (engine.config.capture_pageview) {
    engine.captureFirstView();
  }
  engine.enableQueue();
};

/** PostHog's public client. Its method names match PostHog's own script. */
export class PostHog {
  #conversations: Conversations | undefined;
  #engine: Engine | undefined;
  #identity: Identity | undefined;
  #exceptions: Exceptions | undefined;
  #logs: Logs | undefined;
  #metrics: Metrics | undefined;
  #replay: Replay | undefined;
  #surveys: Surveys | undefined;
  readonly version = libraryVersion;
  readonly #named = new Map<string, PostHog>();
  #afterInit: (() => void) | undefined;
  /** Clients that start now wait for permission. */
  #waits: boolean;
  /** The last decision that the page passed to `consent`. */
  #decision: boolean | undefined;
  readonly people = {
    set: (
      given: string | Properties,
      value?: Value,
      listener?: PersonListener
    ) => {
      this.setPersonProperties(isText(given) ? { [given]: value } : given);
      listener?.({});
    },
    set_once: (
      given: string | Properties,
      value?: Value,
      listener?: PersonListener
    ) => {
      this.setPersonProperties(
        undefined,
        isText(given) ? { [given]: value } : given
      );
      listener?.({});
    },
  };

  /** The page's call that made this client. Without it, no account is claimed. */
  readonly #route: string | undefined;
  readonly #claims: ReturnType<typeof accountClaims> | undefined;

  /** Pass `consent: false` to keep every client that starts here waiting. */
  constructor({
    consent = true,
    route,
  }: { consent?: boolean; route?: string | undefined } = {}) {
    this.#waits = !consent;
    this.#route = route;
    this.#claims = route === undefined ? undefined : accountClaims(route);
  }

  /** Record numbers that PostHog charts over time. */
  readonly metrics = {
    count: (name: string, value?: number, details?: MetricDetails) =>
      this.#metrics?.count(name, value, details),
    flush: () => this.#metrics?.flush(),
    gauge: (name: string, value: number, details?: MetricDetails) =>
      this.#metrics?.gauge(name, value, details),
    histogram: (name: string, value: number, details?: MetricDetails) =>
      this.#metrics?.histogram(name, value, details),
  };
  /** Send log records with a severity. */
  readonly logger = {
    debug: this.#writer("debug"),
    error: this.#writer("error"),
    fatal: this.#writer("fatal"),
    info: this.#writer("info"),
    trace: this.#writer("trace"),
    warn: this.#writer("warn"),
  };
  #writer(level: LogLevel) {
    return (body: string, attributes?: Properties) =>
      this.captureLog({ ...(attributes && { attributes }), body, level });
  }
  captureLog(record: LogRecord) {
    this.#logs?.capture(record);
  }

  get __loaded() {
    return this.#engine !== undefined;
  }
  get config(): Config | undefined {
    return this.#engine?.config;
  }
  get featureFlags() {
    return this.#engine?.flags;
  }
  /** Survey calls that PostHog groups, such as `surveys.markSurveyAsSeen`. */
  get surveys() {
    return this.#surveys;
  }
  /** The support chat, and the calls behind it. */
  get conversations() {
    return this.#conversations;
  }
  get instances(): ReadonlyMap<string, PostHog> {
    return this.#named;
  }
  /** Run a call that needs `init`. */
  #with<Result>(task: (engine: Engine, identity: Identity) => Result) {
    if (this.#engine && this.#identity) {
      return task(this.#engine, this.#identity);
    }
    console.warn("[PostHog]", "Call init() before using PostHog.");
  }

  init(token: string, options: InitOptions = {}, name?: string): PostHog {
    if (name && name !== "posthog") {
      const existing = this.#named.get(name);
      if (existing) {
        return existing;
      }
      const client = new PostHog({
        consent: !this.#waits,
        route: this.#route,
      });
      client.#decision = this.#decision;
      this.#named.set(name, client);
      if (!(name in this)) {
        // Pages read a named client as posthog.<name>.
        Object.defineProperty(this, name, {
          configurable: true,
          enumerable: true,
          value: client,
        });
      }
      client.init(token, { ...options, name });
      return client;
    }
    const project = isText(token) ? token.trim() : "";
    if (!project) {
      console.error("[PostHog]", "init() needs a project token.");
      return this;
    }
    if (this.#engine) {
      this.#engine.log.problem(
        "PostHog is already initialized. This call has no effect."
      );
      return this;
    }
    // A listener of the claim can close this client or start it itself.
    if (this.#claims?.add(`posthog:${project}`) === false) {
      return this;
    }
    // It can also start this client for another project.
    if (this.__loaded) {
      this.#claims?.drop(`posthog:${project}`);
      return this;
    }
    const engine = new Engine(
      this.#configFor(project, options),
      this.#waits || this.#decision === false,
      this.#decision === undefined
    );
    const identity = new Identity(engine);
    this.#engine = engine;
    this.#identity = identity;
    engine.enterCookieless = () => enterCookieless(engine, identity);
    followDecisions(engine, (granted) =>
      this.#follow(engine, identity, granted)
    );
    const features = createFeatures(engine, this);
    this.#conversations = features.conversations;
    this.#exceptions = features.exceptions;
    this.#logs = features.logs;
    this.#metrics = features.metrics;
    this.#replay = features.replay;
    this.#surveys = features.surveys;
    engine.start(features.all);
    identity.start();
    this.#openAfterSegment(engine, identity, options);
    readDevice(engine);
    const drain = this.#afterInit;
    this.#afterInit = undefined;
    drain?.();
    return this;
  }
  /** Apply the page's consent decision before anything starts. */
  #configFor(token: string, options: InitOptions) {
    const config = createConfig(token, options);
    // With "on_reject", refusing by default would send cookieless events. It waits by itself.
    if (this.#waits && config.cookieless_mode !== "on_reject") {
      config.opt_out_capturing_by_default = true;
    }
    if (config.cookieless_mode === "always") {
      return config;
    }
    const consent = new Consent(() => config);
    if (this.#decision === false) {
      consent.set(false);
    } else if (this.#decision && consent.optedOut) {
      consent.set(true);
    }
    return config;
  }
  /** Run a task once the main client starts, such as a snippet's queue. */
  onFirstInit(task: () => void) {
    this.#afterInit = task;
  }
  /** Run one call, or a task, in the form that PostHog's snippet queues. */
  push(entry: Entry) {
    runCalls(this, [entry]);
  }
  #openAfterSegment(engine: Engine, identity: Identity, options: InitOptions) {
    const open = () => {
      try {
        options.loaded?.(this);
      } catch (error) {
        engine.log.problem("The loaded function failed", String(error));
      }
      engine.enableQueue();
      markInternalUser(engine, identity);
      engine.open();
    };
    if (!options.segment) {
      open();
      return;
    }
    const connect = async () => {
      await quietly(connectSegment(engine, identity));
      if (!engine.signal.aborted) {
        open();
      }
    };
    quietly(connect());
  }
  capture(
    event: string,
    properties?: Properties | null,
    options?: CaptureOptions
  ) {
    return this.#with((engine) => engine.capture(event, properties, options));
  }
  register(values: Properties, days?: number) {
    this.#with((engine) => {
      engine.prepareRegistration();
      engine.persistence.register(values, days);
    });
  }
  register_once(values: Properties, placeholder?: Value, days?: number) {
    this.#with((engine) => {
      engine.prepareRegistration();
      engine.persistence.registerOnce(values, placeholder, days);
    });
  }
  register_for_session(values: Properties) {
    this.#with((engine) => engine.registerForSession(values));
  }
  unregister(name: string) {
    this.#with(({ persistence }) => persistence.unregister(name));
  }
  unregister_for_session(name: string) {
    this.#with((engine) => engine.unregisterForSession(name));
  }
  /** Internal. Change stored values. Those that become undefined are removed. */
  rewriteStored(change: (value: Value, name: string) => Value) {
    this.#with(({ persistence, sessionStore }) => {
      persistence.rewrite(change);
      sessionStore.rewrite(change);
    });
  }
  get_property(name: string): Value {
    return this.#engine?.persistence.get(name);
  }
  getSessionProperty(name: string): Value {
    return this.#engine?.sessionStore.get(name);
  }

  identify(id: string, set?: Properties, once?: Properties) {
    this.#with((_, identity) => identity.identify(id, set, once));
  }
  setPersonProperties(set?: Properties, once?: Properties) {
    this.#with((_, identity) => identity.setPersonProperties(set, once));
  }
  unsetPersonProperties(names: string | string[]) {
    this.#with((_, identity) => identity.unsetPersonProperties(names));
  }
  createPersonProfile() {
    this.#with((_, identity) => identity.createPersonProfile());
  }
  setInternalOrTestUser() {
    this.#with((_, identity) => identity.setInternalOrTestUser());
  }
  group(type: string, key: string, properties?: Properties) {
    this.#with((_, identity) => identity.group(type, key, properties));
  }
  resetGroups() {
    this.#with((_, identity) => identity.resetGroups());
  }
  getGroups(): Properties {
    return this.#engine?.groups ?? {};
  }
  alias(id: string, original?: string) {
    return this.#with((_, identity) => identity.alias(id, original));
  }
  reset(given?: boolean | ResetOptions) {
    this.#with((_, identity) =>
      identity.reset(
        given === true || !given ? { resetDeviceID: given === true } : given
      )
    );
  }
  get_distinct_id() {
    return this.#engine?.distinctId ?? "";
  }
  get_session_id() {
    return this.#engine?.session?.check(true).sessionId ?? "";
  }
  getPageViewId() {
    return this.#engine?.views.id;
  }
  get_session_replay_url(options: ReplayUrlOptions = {}) {
    const session = this.#engine?.session?.check(true);
    if (!this.#engine || !session) {
      return "";
    }
    const { config, router } = this.#engine;
    const url = router.url(
      "ui",
      `/project/${config.token}/replay/${session.sessionId}`
    );
    if (!options.withTimestamp || !session.sessionStartTimestamp) {
      return url;
    }
    const elapsed = Math.floor(
      (Date.now() - session.sessionStartTimestamp) / 1000
    );
    return `${url}?t=${Math.max(elapsed - (options.timestampLookBack ?? 10), 0)}`;
  }

  /** Address of this visitor's page in PostHog. */
  get personUrl() {
    const engine = this.#engine;
    return engine
      ? engine.router.url(
          "ui",
          `/project/${engine.config.token}/person/${engine.distinctId}`
        )
      : "";
  }
  /** Create an integration that links Sentry's errors to PostHog, and back. */
  sentryIntegration(options?: SentryOptions) {
    return {
      name: "posthog-js",
      processEvent: createSentryProcessor(
        {
          links: () => this.#sentryLinks(),
          send: (exception) => this.#exceptions?.send(exception),
        },
        options
      ),
    };
  }
  #sentryLinks() {
    const engine = this.#engine;
    if (!engine?.capturing) {
      return;
    }
    const recorded = recordOf(engine.persistence.get(stored.replaySize));
    const hasReplay =
      recorded.sessionId === this.get_session_id() &&
      (numberOf(recorded.size) ?? 0) > 0;
    return {
      person: this.personUrl,
      replay: hasReplay
        ? this.get_session_replay_url({ withTimestamp: true })
        : undefined,
    };
  }

  getFeatureFlag(key: string, options?: FlagLookup): FlagValue | undefined {
    return this.#with(({ flags }) => flags.getFeatureFlag(key, options));
  }
  getFeatureFlagPayload(key: string) {
    return this.#with(({ flags }) => flags.getFeatureFlagPayload(key));
  }
  getFeatureFlagResult(key: string, options?: FlagLookup) {
    return this.#with(({ flags }) => flags.getFeatureFlagResult(key, options));
  }
  getAllFeatureFlags() {
    return this.#engine?.flags.getAllFeatureFlags() ?? [];
  }
  isFeatureEnabled(
    key: string,
    options?: FlagLookup & { defaultValue?: boolean }
  ) {
    return this.#with(({ flags }) => flags.isFeatureEnabled(key, options));
  }
  reloadFeatureFlags() {
    this.#with(({ flags }) => flags.reloadFeatureFlags());
  }
  updateFlags(
    flags: FlagValues,
    payloads?: Properties,
    options?: { merge?: boolean }
  ) {
    this.#with((engine) => engine.flags.updateFlags(flags, payloads, options));
  }
  overrideFeatureFlags(options: false | string[] | FlagValues | FlagOverrides) {
    this.#with(({ flags }) => flags.overrideFeatureFlags(options));
  }
  onFeatureFlags(listener: FlagListener) {
    return this.#with(({ flags }) => flags.onFeatureFlags(listener)) ?? nothing;
  }
  updateEarlyAccessFeatureEnrollment(
    key: string,
    enrolled: boolean,
    stage?: string
  ) {
    this.#with(({ flags }) =>
      flags.updateEarlyAccessFeatureEnrollment(key, enrolled, stage)
    );
  }
  getEarlyAccessFeatures(
    listener: EarlyAccessListener,
    force?: boolean,
    stages?: string[]
  ) {
    this.#with(({ flags }) =>
      flags.getEarlyAccessFeatures(listener, force, stages)
    );
  }
  setPersonPropertiesForFlags(properties: Properties, reload?: boolean) {
    this.#with(({ flags }) =>
      flags.setPersonPropertiesForFlags(properties, reload)
    );
  }
  resetPersonPropertiesForFlags(reload?: boolean) {
    this.#with(({ flags }) => flags.resetPersonPropertiesForFlags(reload));
  }
  setGroupPropertiesForFlags(
    groups: Record<string, Properties>,
    reload?: boolean
  ) {
    this.#with((engine) => {
      if (engine.requirePerson("setGroupPropertiesForFlags()")) {
        engine.flags.setGroupPropertiesForFlags(groups, reload);
      }
    });
  }
  resetGroupPropertiesForFlags(type?: string) {
    this.#with(({ flags }) => flags.resetGroupPropertiesForFlags(type));
  }

  on<Name extends keyof PublicMessages>(
    name: Name,
    listener: (message: PublicMessages[Name]) => void
  ): () => void {
    const engine = this.#engine;
    if (!engine) {
      return nothing;
    }
    if (name === "featureFlagsReloading") {
      // SAFETY: The name selects the listener's message type.
      const reloading = listener as (message: true) => void;
      return engine.flags.onReloading(() => reloading(true));
    }
    // SAFETY: The name selects the listener's message type.
    const captured = listener as (message: CaptureResult) => void;
    return engine.events.on("captured", captured);
  }
  /** Called by site apps and integrations for each event that is sent. */
  _addCaptureHook(listener: (event: string, message: CaptureResult) => void) {
    return this.on("eventCaptured", (message) =>
      listener(message.event, message)
    );
  }
  _isIdentified() {
    return this.#engine?.identified ?? false;
  }
  onSessionId(listener: SessionListener) {
    return this.#engine?.session?.onChange(listener) ?? nothing;
  }

  getSurveys(use: SurveyListener, force?: boolean) {
    if (this.#surveys) {
      this.#surveys.getSurveys(use, force);
    } else {
      use([], { error: notLoaded, isLoaded: false });
    }
  }
  onSurveysLoaded(use: SurveyListener) {
    if (this.#surveys) {
      return this.#surveys.onSurveysLoaded(use);
    }
    use([], { error: notLoaded, isLoaded: false });
    return nothing;
  }
  getActiveMatchingSurveys(use: SurveyListener, force?: boolean) {
    if (this.#surveys) {
      this.#surveys.getActiveMatchingSurveys(use, force);
    } else {
      use([], { error: notLoaded, isLoaded: false });
    }
  }
  onActiveMatchingSurveysChanged(use: SurveyListener) {
    if (this.#surveys) {
      return this.#surveys.onActiveMatchingSurveysChanged(use);
    }
    use([], { error: notLoaded, isLoaded: false });
    return nothing;
  }
  /** Fill the element that the selector finds with a survey. */
  renderSurvey(survey: string | Properties, selector: string) {
    this.#surveys?.renderSurvey(survey, selector);
  }
  displaySurvey(id: string, options?: DisplayOptions) {
    this.#surveys?.displaySurvey(id, options);
  }
  cancelPendingSurvey(id: string) {
    this.#surveys?.cancelPendingSurvey(id);
  }
  canRenderSurvey(survey: string | Properties): SurveyVisibility {
    return (
      this.#surveys?.canRenderSurvey(survey) ?? {
        disabledReason: notLoaded,
        visible: false,
      }
    );
  }
  canRenderSurveyAsync(id: string, force?: boolean): Promise<SurveyVisibility> {
    return (
      this.#surveys?.canRenderSurveyAsync(id, force) ??
      Promise.resolve({ disabledReason: notLoaded, visible: false })
    );
  }

  /**
   * Show the conversations of a visitor whom your own server identified. `hash`
   * proves the ID.
   */
  setIdentity(id: string, hash: string) {
    this.#with(({ config }) => {
      delete config.identity_claims;
      config.identity_distinct_id = id;
      config.identity_hash = hash;
      this.alias(id);
      this.#conversations?.followIdentity();
    });
  }
  clearIdentity() {
    this.#with(({ config }) => {
      forgetProof(config);
      this.#conversations?.followIdentity();
    });
  }

  /** Report an error that the page caught. */
  captureException(error: Thrown, properties?: Properties) {
    return this.#exceptions?.capture(error, properties);
  }
  /** Report what a person thinks of an answer from a model. */
  captureTraceFeedback(traceId: string | number, text: string) {
    this.capture("$ai_feedback", {
      $ai_feedback_text: text,
      $ai_trace_id: String(traceId),
    });
  }
  /** Report a measurement of an answer from a model. */
  captureTraceMetric(
    traceId: string | number,
    name: string,
    value: string | number | boolean
  ) {
    this.capture("$ai_metric", {
      $ai_metric_name: name,
      $ai_metric_value: String(value),
      $ai_trace_id: String(traceId),
    });
  }
  /** Remember what happened, and attach it to the next error. */
  addExceptionStep(message: string, properties?: Properties) {
    this.#exceptions?.addStep(message, properties);
  }
  startExceptionAutocapture(options: boolean | ExceptionOptions = true) {
    this.set_config({ capture_exceptions: options });
  }
  stopExceptionAutocapture() {
    this.set_config({ capture_exceptions: false });
  }

  /** Turn session replay on, and skip the conditions that are named, or all of them. */
  startSessionRecording(options?: boolean | ReplayStart) {
    this.#with((engine) => {
      const { event_trigger, linked_flag, sampling, url_trigger }: ReplayStart =
        options === true ? skipAll : options || {};
      const skipped = new Map<Override, boolean | undefined>([
        ["sampling", sampling],
        ["flag", linked_flag],
        ["url", url_trigger],
        ["event", event_trigger],
      ]);
      const kinds = [...skipped].filter(([, skip]) => skip);
      if (kinds.length > 0) {
        engine.session?.check();
      }
      for (const [kind] of kinds) {
        this.#replay?.override(kind);
      }
      this.set_config({ disable_session_recording: false });
    });
  }
  stopSessionRecording() {
    this.set_config({ disable_session_recording: true });
  }
  sessionRecordingStarted() {
    return this.#replay?.started ?? false;
  }
  /** Keep the session active for something that page events do not show. */
  markUserActivity(reason?: string) {
    this.#replay?.markActivity(reason);
  }

  set_config(options: InitOptions) {
    this.#with((engine, identity) => {
      const hadSegment = engine.config.segment !== undefined;
      engine.configure(options);
      if (!hadSegment && options.segment) {
        quietly(connectSegment(engine, identity, false));
      }
    });
  }
  debug(enabled?: boolean) {
    this.set_config({ debug: enabled !== false });
  }

  opt_in_capturing(options: OptInOptions = {}) {
    this.#with((engine, identity) => {
      if (engine.config.cookieless_mode === "always" && !engine.refused) {
        engine.log.warn("Opting in has no effect in cookieless mode.");
        return;
      }
      if (PostHog.#allow(engine, identity, options)) {
        announceDecision(engine, true);
      }
    });
  }
  /** Start to collect. Report whether this is a new decision. */
  static #allow(
    engine: Engine,
    identity: Identity,
    { captureEventName: event = "$opt_in", captureProperties }: OptInOptions
  ) {
    const { config, consent } = engine;
    const stores = config.cookieless_mode !== "always";
    if (stores && consent.cookieless) {
      identity.reset({ resetDeviceID: true }, true);
      engine.dropSession();
      engine.startSession();
    }
    const granted = stores && consent.status === "granted";
    const { refused } = engine;
    engine.refused = false;
    if (granted && refused) {
      engine.adoptVisitor();
    } else if (granted) {
      engine.reconcile();
    }
    engine.release();
    if (stores) {
      consent.set(true);
    }
    engine.applyConsent();
    engine.enableQueue();
    engine.notifyOptions();
    engine.load();
    if (stores && !granted && event) {
      engine.capture(event, captureProperties, { send_instantly: true });
    }
    engine.persistence.syncCookie();
    engine.adoptReplacedIdentity();
    engine.flags.sendFlagCallsPendingCapture();
    if (config.capture_pageview) {
      engine.captureFirstView();
    }
    return !granted;
  }
  opt_out_capturing() {
    this.#with((engine, identity) => {
      const { cookieless_mode: mode } = engine.config;
      if (mode === "always" && !engine.forgetsRefusal) {
        engine.log.warn("Opting out has no effect in cookieless mode.");
        return;
      }
      if (mode !== "on_reject" && !engine.consent.optedOut) {
        for (const feature of engine.features) {
          feature.beforeOptOut?.();
        }
      }
      if (mode !== "always") {
        engine.consent.set(false);
      }
      PostHog.#refuse(engine, identity);
      if (engine.forgetsRefusal) {
        announceDecision(engine, false);
      }
    });
  }
  static #refuse(engine: Engine, identity: Identity) {
    const { cookieless_mode: mode } = engine.config;
    engine.refused = engine.forgetsRefusal;
    engine.release();
    engine.applyConsent();
    if (mode === "on_reject") {
      enterCookieless(engine, identity);
      engine.load();
    }
    engine.notifyOptions();
    if (engine.forgetsRefusal) {
      if (mode !== "on_reject") {
        identity.reset({ resetDeviceID: true }, true);
      }
      engine.forgetVisitor();
    }
  }
  /** Do what the visitor decided in another tab of this project. */
  #follow(engine: Engine, identity: Identity, granted: boolean) {
    this.#decision = undefined;
    this.#waits = !granted;
    const isRefusal = engine.held && !granted;
    if (engine.refused !== granted && !isRefusal) {
      return;
    }
    const { status } = engine.consent;
    const always = engine.config.cookieless_mode === "always";
    if (granted) {
      if (always || status === "granted") {
        PostHog.#allow(engine, identity, { captureEventName: null });
      }
      return;
    }
    engine.forgetsRefusal = true;
    engine.refused = true;
    // The other tab can have granted consent again before this one hears of the refusal.
    if (always || status === "denied") {
      PostHog.#refuse(engine, identity);
    }
  }
  has_opted_in_capturing() {
    return this.#engine ? !this.#engine.consent.optedOut : false;
  }
  has_opted_out_capturing() {
    return this.#engine?.consent.optedOut ?? false;
  }
  get_explicit_consent_status() {
    return this.#engine?.consent.status ?? "pending";
  }
  is_capturing() {
    return this.#engine?.capturing ?? false;
  }
  clear_opt_in_out_capturing() {
    this.#with((engine) => {
      engine.consent.reset();
      engine.applyConsent();
      engine.notifyOptions();
      engine.load();
    });
  }

  /**
   * Follow a consent decision that the page made, in this client, in named ones
   * and in those that start later. A refusal also forgets the visitor.
   */
  consent(granted: boolean) {
    this.#decision = granted;
    if (granted) {
      this.#waits = false;
    }
    if (this.#engine && !granted) {
      this.#engine.forgetsRefusal = true;
      this.opt_out_capturing();
    } else if (this.#engine?.isWaiting) {
      this.opt_in_capturing({ captureEventName: null });
    }
    for (const client of this.#named.values()) {
      client.consent(granted);
    }
  }
  /** Send waiting events now. */
  flush() {
    this.#engine?.flush();
    this.#logs?.flush();
    this.#metrics?.flush();
  }
  /** Send waiting events, then stop. */
  shutdown() {
    this.#logs?.unload();
    this.#metrics?.onUnload();
    this.#engine?.unload();
    this.#close(true);
  }
  /** Stop without sending. Every listener, timer and element is removed. */
  dispose() {
    this.#close(false);
  }
  #close(finish: boolean) {
    this.#claims?.release();
    this.#engine?.dispose(finish);
    this.#conversations = undefined;
    this.#engine = undefined;
    this.#identity = undefined;
    this.#exceptions = undefined;
    this.#logs = undefined;
    this.#metrics = undefined;
    this.#replay = undefined;
    this.#surveys = undefined;
    for (const [name, client] of this.#named) {
      client.dispose();
      Reflect.deleteProperty(this, name);
    }
    this.#named.clear();
  }
  toString() {
    const name = this.config?.name ?? "posthog";
    return name === "posthog" ? name : `posthog.${name}`;
  }
}
