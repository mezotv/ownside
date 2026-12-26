import { untilAborted } from "@ownside/analytics-js/timing";

import type { RudderAnalytics } from "./api.js";
import { parsePage, parseTrack } from "./arguments.js";
import type {
  AliasCall,
  GroupCall,
  IdentifyCall,
  PageCall,
  TrackCall,
} from "./arguments.js";
import { queryCalls, replay } from "./calls.js";
import type { QueuedCall } from "./calls.js";
import { currentCipher, legacyCipher, plainCipher } from "./cipher.js";
import { Consents } from "./consents.js";
import { CustomContext } from "./custom-context.js";
import { createDelivery } from "./delivery.js";
import type { Delivery } from "./delivery.js";
import { Destinations } from "./destinations.js";
import type {
  CustomIntegration,
  IntegrationAnalytics,
  IntegrationClass,
} from "./destinations.js";
import { chooseTypes, createEngines } from "./entries.js";
import { watchEnvironment } from "./environment.js";
import type { Environment } from "./environment.js";
import { createReporter } from "./errors.js";
import { EventFactory } from "./events.js";
import type { Call } from "./events.js";
import { collectEvidence } from "./evidence.js";
import { Requests } from "./http.js";
import { Logger, errorOf, isLogLevel } from "./logger.js";
import type { RudderStackLoadOptions } from "./options.js";
import { CookieService, cookieServiceSetup } from "./server-cookies.js";
import {
  activePlugins,
  isUrl,
  parseOptions,
  parseStorage,
  parseTransport,
  withoutSlash,
} from "./settings.js";
import type { IsActive, Source, StorageSettings } from "./settings.js";
import { isBlocked, readSource } from "./source.js";
import { copy, fieldsOf, isCallable, isText } from "./values.js";
import type { Argument, Fields, Value } from "./values.js";
import { Visitor } from "./visitor.js";

const manager = "AnalyticsCore";
const blockedCategory = "RudderJS-Initiated";

export interface CoreSetup {
  /** The object that callbacks and page events receive. */
  analytics: () => RudderAnalytics;
  integrationAnalytics: IntegrationAnalytics;
  integrationClasses: Readonly<Record<string, IntegrationClass>>;
  /** Calls that the page queued before the client existed. */
  queued: QueuedCall[];
  signal: AbortSignal;
}
export interface LoadSetup {
  dataPlaneUrl: string;
  options: RudderStackLoadOptions;
  /** When the page loaded, for the time on the page. */
  pageViewId: string;
  writeKey: string;
}

interface Buffered {
  name: string;
  run: () => void;
}
/** Parts that exist once the account settings arrived. */
interface Services {
  delivery: Delivery;
  destinations: Destinations;
  events: EventFactory;
  visitor: Visitor;
}
interface Running {
  consents: Consents;
  dataPlaneUrl: string;
  environment: Environment;
  options: Fields;
  pageView: { id: string | undefined } | undefined;
  reporter: ReturnType<typeof createReporter>;
  requests: Requests;
  storage: StorageSettings;
  writeKey: string;
}

const readCookie = (
  match: (name: string) => boolean,
  page: Pick<Document, "cookie"> = document
) => {
  const pair = page.cookie
    .split("; ")
    .find((item) => match((item.split("=")[0] ?? "").trim()));
  const value = pair?.split("=")[1];
  try {
    return value ? decodeURIComponent(value) : value;
  } catch {
    // Another script can store text that does not decode.
  }
};

/** The options of automatic tracking inherit from each other. */
export const pageLifecycleOf = (autoTrack: Value) => {
  const all = fieldsOf(autoTrack);
  const page = fieldsOf(all.pageLifecycle);
  const hasPage = (page.enabled ?? all.enabled) === true;
  return {
    events: page.events,
    hasPage,
    isEnabled: all.enabled === true || hasPage,
    options: fieldsOf(page.options ?? all.options),
  };
};

type ChooseTypes = (storage: Value) => ReturnType<typeof chooseTypes>;
const notReady: ChooseTypes = () => {
  throw new Error("The storage is not ready");
};

/** The part of the client that starts once and then processes parsed calls. */
export class Core {
  #buffer: Buffered[] = [];
  #chooseTypes = notReady;
  readonly #context: CustomContext;
  #evidence: (() => Fields) | undefined;
  #isAdBlocked = false;
  #isDraining = false;
  #isLoaded = false;
  /** Whether the destinations are ready, or getting ready. */
  #isPrepared = false;
  #isReady = false;
  readonly #logger = new Logger();
  #readyListeners: (() => void)[] = [];
  #running: Running | undefined;
  #services: Services | undefined;
  readonly #setup: CoreSetup;
  #work: Promise<void> | undefined;

  constructor(setup: CoreSetup) {
    this.#setup = setup;
    this.#context = new CustomContext(this.#logger);
  }

  get logger() {
    return this.#logger;
  }

  get isLoaded() {
    return this.#isLoaded;
  }
  /** Whether a valid load call was made. */
  get isStarted() {
    return this.#running !== undefined;
  }

  /** Start with an account. Only the first valid call counts. */
  load({ dataPlaneUrl, options, pageViewId, writeKey }: LoadSetup) {
    if (this.#running) {
      return;
    }
    const logger = this.#logger;
    if (!isText(writeKey) || !writeKey.trim()) {
      logger.error(
        `${manager}:: The write key "${String(writeKey)}" is invalid. It must be a non-empty string. Please check that the write key is correct and try again.`
      );
      return;
    }
    if (!isUrl(dataPlaneUrl)) {
      logger.error(
        `${manager}:: The data plane URL "${String(dataPlaneUrl)}" is invalid. It must be a valid URL string. Please check that the data plane URL is correct and try again.`
      );
      return;
    }
    const { context, getSourceConfig, onLoaded, ...given } = options;
    if (context !== undefined) {
      this.#context.set(context);
    }
    const settings = parseOptions(given);
    const { logLevel } = settings;
    const level = logLevel ?? "ERROR";
    logger.setMinLogLevel(isLogLevel(level) ? level : "LOG");
    if (!this.#checkBaseUrls(settings)) {
      return;
    }
    const { signal } = this.#setup;
    const environment = watchEnvironment(settings.uaChTrackLevel, signal);
    const pageLifecycle = pageLifecycleOf(settings.autoTrack);
    const storage = parseStorage(settings, logger);
    let source: Source | undefined;
    this.#running = {
      consents: new Consents(settings, logger),
      dataPlaneUrl: withoutSlash(dataPlaneUrl),
      environment,
      options: settings,
      pageView: pageLifecycle.isEnabled
        ? { id: pageLifecycle.hasPage ? pageViewId : undefined }
        : undefined,
      reporter: createReporter({
        details: () => ({
          context: environment(),
          pageViewId,
          sessionId: this.#services?.visitor.value("sessionInfo").id,
          source,
        }),
        logger,
        writeKey,
      }),
      requests: new Requests(writeKey, signal),
      storage,
      writeKey,
    };
    const running = this.#running;
    this.#work = this.#start(
      running,
      async () => {
        const { options: all, reporter, requests } = running;
        source = await readSource({
          getSourceConfig,
          logger,
          options: all,
          report: reporter.report,
          requests,
          writeKey,
        });
        return source;
      },
      onLoaded
    );
  }

  /** Wait until the client started and everything that is due was sent. */
  async flush() {
    const { signal } = this.#setup;
    await untilAborted(signal, this.#work ?? Promise.resolve());
    if (!signal.aborted) {
      await this.#services?.delivery.flush();
    }
  }

  ready(listener: Argument) {
    this.#perform("ready", () => {
      this.#leave("New ready invocation");
      if (!isCallable(listener)) {
        this.#logger.error(
          "ReadyAPI:: The provided callback parameter is not a function."
        );
        return;
      }
      // SAFETY: The page passes a function without parameters.
      const run = listener as () => void;
      if (this.#isReady) {
        this.#call(run, "ReadyAPI");
      } else {
        this.#readyListeners.push(run);
      }
    });
  }
  page(call: PageCall) {
    this.#perform("page", () => this.#page(call, this.#context.get()));
  }
  track(call: TrackCall) {
    this.#perform("track", () => this.#track(call, this.#context.get()));
  }
  identify(call: IdentifyCall) {
    this.#perform("identify", () => {
      this.#leave("New identify event");
      const visitor = this.#services?.visitor;
      const current = visitor?.value("userId");
      if (call.userId && current && call.userId !== current) {
        visitor?.reset(false);
      }
      if (call.userId !== null) {
        visitor?.setUserId(call.userId);
      }
      visitor?.setUserTraits(call.traits);
      this.#add({ ...call, type: "identify" }, this.#context.get());
    });
  }
  group(call: GroupCall) {
    this.#perform("group", () => {
      this.#leave("New group event");
      const visitor = this.#services?.visitor;
      if (call.groupId !== null) {
        visitor?.setGroupId(call.groupId);
      }
      visitor?.setGroupTraits(call.traits);
      this.#add({ ...call, type: "group" }, this.#context.get());
    });
  }
  alias(call: AliasCall) {
    this.#perform("alias", () => {
      this.#leave("New alias event");
      const visitor = this.#services?.visitor;
      const from =
        call.from ?? (visitor?.value("userId") || visitor?.anonymousId());
      this.#add({ ...call, from, type: "alias" }, this.#context.get());
    });
  }
  reset(options?: Value) {
    this.#perform("reset", () => {
      this.#leave("New reset invocation");
      this.#services?.visitor.reset(options);
    });
  }
  setAnonymousId(id?: Value, linker?: Value) {
    this.#perform("setAnonymousId", () => {
      this.#leave("New setAnonymousId invocation");
      this.#services?.visitor.setAnonymousId(id, linker);
    });
  }
  startSession(id?: Value) {
    this.#perform("startSession", () => {
      this.#leave("New startSession invocation");
      this.#services?.visitor.startSession(id);
    });
  }
  endSession() {
    this.#perform("endSession", () => {
      this.#leave("New endSession invocation");
      this.#services?.visitor.endSession();
    });
  }
  setCustomContext(value: Value) {
    this.#perform("setCustomContext", () => this.#context.set(value));
  }
  clearCustomContext() {
    this.#perform("clearCustomContext", () => this.#context.clear());
  }
  addCustomIntegration(id: string, integration: CustomIntegration) {
    if (this.#isLoaded) {
      this.#logger.error(
        `${manager}:: Cannot add custom integration for destination ID "${id}" after the SDK is loaded.`
      );
      return;
    }
    this.#buffer.push({
      name: "addCustomIntegration",
      run: () => {
        this.#leave("New addCustomIntegration invocation");
        this.#services?.destinations.addCustom(id, integration);
      },
    });
  }
  /** The visitor decided in the consent manager of the page. */
  consent(options?: Value) {
    this.#perform("consent", () => this.#decide(options));
  }

  setAuthToken(token: Value) {
    this.#services?.visitor.setAuthToken(token);
  }
  getAnonymousId(options?: Value) {
    const unknown = this.#running ? "" : undefined;
    return this.#services
      ? this.#services.visitor.anonymousId(options)
      : unknown;
  }
  getUserId() {
    return this.#services?.visitor.value("userId") ?? "";
  }
  getUserTraits() {
    return this.#services?.visitor.value("userTraits") ?? {};
  }
  getGroupId() {
    return this.#services?.visitor.value("groupId") ?? "";
  }
  getGroupTraits() {
    return this.#services?.visitor.value("groupTraits") ?? {};
  }
  getSessionId() {
    return this.#services?.visitor.sessionId() ?? null;
  }
  getCustomContext() {
    return this.#context.get();
  }

  #leave(name: string) {
    this.#running?.reporter.leave(name);
  }
  /** Calls wait until the client is loaded and older calls have run. */
  #perform(name: string, run: () => void) {
    if (this.#setup.signal.aborted) {
      return;
    }
    if (!this.#isLoaded || this.#isDraining) {
      this.#buffer.push({ name, run });
    } else {
      run();
    }
  }
  #call(run: () => void, source: string) {
    try {
      run();
    } catch (error) {
      this.#logger.error(
        `${source}:: The callback threw an exception`,
        errorOf(error)
      );
    }
  }

  #checkBaseUrls(options: Fields) {
    for (const [name, url] of [
      ["integrations", options.destSDKBaseURL],
      ["plugins", options.pluginsSDKBaseURL],
    ] as const) {
      if (url && !isUrl(url)) {
        this.#logger.error(
          `ConfigManager:: The base URL "${String(url)}" for ${name} is not valid.`
        );
        return false;
      }
    }
    return true;
  }
  async #start(
    running: Running,
    getSource: () => Promise<Source | undefined>,
    onLoaded: RudderStackLoadOptions["onLoaded"]
  ) {
    try {
      if (running.options.sendAdblockPage === true) {
        this.#watchBlocker(running);
      }
      const source = await getSource();
      if (source && !this.#setup.signal.aborted) {
        this.#services = this.#createServices(running, source);
        await this.#open(running, this.#services, onLoaded);
      }
    } catch (error) {
      if (!this.#setup.signal.aborted) {
        running.reporter.report(
          manager,
          "Failed to load the SDK",
          errorOf(error)
        );
      }
    }
  }
  async #watchBlocker({ options, requests, writeKey }: Running) {
    this.#isAdBlocked = await isBlocked(
      requests,
      options,
      writeKey,
      new Logger()
    );
  }

  #createServices(running: Running, source: Source): Services {
    const { consents, dataPlaneUrl, options, reporter, requests, storage } =
      running;
    const logger = this.#logger;
    const { signal } = this.#setup;
    const { report } = reporter;
    if (source.reportErrors) {
      reporter.sendTo(requests, `${dataPlaneUrl}/rsaMetrics`);
    }
    const transport = parseTransport(options, logger);
    const isActive = activePlugins(
      options,
      {
        consent: consents.enabled ? consents.plugin : undefined,
        encryption: storage.encryption,
        migrate: storage.migrate,
        transport,
      },
      logger
    );
    if (isActive("AgentEvidence")) {
      this.#evidence = collectEvidence(signal);
    }
    const visitor = this.#createVisitor(running, source, isActive);
    consents.start(
      isActive,
      source.resolutionStrategy(consents.provider),
      readCookie,
      signal
    );
    const shared = {
      dataPlaneUrl,
      logger,
      options,
      report,
      requests,
      signal,
      writeKey: running.writeKey,
    };
    const delivery = createDelivery({ ...shared, transport });
    if (!(consents.pre.enabled && consents.pre.delivery === "buffer")) {
      delivery.queue.start();
    }
    return {
      delivery,
      destinations: new Destinations({
        ...shared,
        analytics: this.#setup.integrationAnalytics,
        authToken: () => visitor.value("authToken"),
        classes: this.#setup.integrationClasses,
        consents,
        destinations: source.destinations,
        isActive,
      }),
      events: new EventFactory({
        consents,
        environment: running.environment,
        logger,
        options,
        pageView: running.pageView,
        visitor,
      }),
      visitor,
    };
  }
  #createVisitor(running: Running, source: Source, isActive: IsActive) {
    const { consents, options, reporter, requests, storage } = running;
    const logger = this.#logger;
    const service = cookieServiceSetup(options, storage.cookie, logger);
    const { engines, settings } = createEngines(
      service?.cookie ?? storage.cookie,
      options.sameDomainCookiesOnly === true,
      this.#setup.signal
    );
    this.#chooseTypes = (given) =>
      chooseTypes(fieldsOf(given), consents.pre, engines, logger);
    const ciphers = {
      StorageEncryption: currentCipher,
      StorageEncryptionLegacy: legacyCipher,
    };
    return new Visitor({
      cipher: isActive(storage.encryption)
        ? ciphers[storage.encryption]
        : plainCipher,
      cookies:
        service &&
        ((store, visitor) =>
          new CookieService({
            cookie: settings,
            logger,
            requests,
            signal: this.#setup.signal,
            store,
            url: service.url,
            valueOf: (name) => visitor.value(name),
            workspaceId: source.workspaceId,
          })),
      engines,
      isActive,
      logger,
      migrate: storage.migrate && isActive("StorageMigrator"),
      options,
      report: reporter.report,
      types: this.#chooseTypes(options.storage),
    });
  }

  /** Run the waiting calls, then get the destinations ready. */
  async #open(
    { consents }: Running,
    { visitor }: Services,
    onLoaded: RudderStackLoadOptions["onLoaded"]
  ) {
    // Each step below runs code of the page, which can refuse or dispose.
    const { signal } = this.#setup;
    visitor.together(() => this.#drain());
    if (signal.aborted) {
      return;
    }
    if (onLoaded !== undefined) {
      if (isCallable(onLoaded)) {
        this.#call(() => onLoaded(this.#setup.analytics()), "LoadAPI");
      } else {
        this.#logger.error(
          "LoadAPI:: The provided callback parameter is not a function."
        );
      }
    }
    if (signal.aborted) {
      return;
    }
    this.#announce("RSA_Initialised");
    if (signal.aborted) {
      return;
    }
    if (consents.pre.enabled) {
      this.#finish();
    } else {
      await this.#prepareDestinations();
    }
  }
  #drain() {
    const own = this.#buffer;
    this.#buffer = [];
    for (const call of [...queryCalls(), ...this.#setup.queued]) {
      replay(this, call);
    }
    // A consent decision has to apply to everything that came before it.
    const index = own.findLastIndex(({ name }) => name === "consent") + 1;
    this.#buffer = [
      ...own.slice(0, index),
      ...this.#buffer,
      ...own.slice(index),
    ];
    this.#isLoaded = true;
    this.#isDraining = true;
    try {
      for (let call = this.#buffer.shift(); call; call = this.#buffer.shift()) {
        if (this.#setup.signal.aborted) {
          this.#buffer = [];
          return;
        }
        try {
          call.run();
        } catch (error) {
          this.#running?.reporter.report(
            manager,
            "Failed to process a buffered API call",
            errorOf(error)
          );
        }
      }
    } finally {
      this.#isDraining = false;
    }
  }
  async #prepareDestinations() {
    if (this.#isPrepared) {
      return;
    }
    this.#isPrepared = true;
    await this.#services?.destinations.start();
    if (!this.#setup.signal.aborted) {
      this.#finish();
    }
  }
  /** Runs again after a consent decision, because destinations start then. */
  #finish() {
    this.#isReady = true;
    const { signal } = this.#setup;
    for (const listener of this.#readyListeners) {
      if (signal.aborted) {
        return;
      }
      this.#call(listener, "ReadyAPI");
    }
    if (!signal.aborted) {
      this.#announce("RSA_Ready");
    }
  }
  #announce(name: string) {
    document.dispatchEvent(
      new CustomEvent(name, {
        bubbles: true,
        cancelable: true,
        composed: true,
        detail: { analyticsInstance: this.#setup.analytics() },
      })
    );
  }

  #decide(options: Value) {
    this.#leave("New consent invocation");
    if (!this.#running || !this.#services) {
      return;
    }
    const { consents } = this.#running;
    const { delivery, destinations, visitor } = this.#services;
    const { enabled: wasWaiting } = consents.pre;
    consents.decide(options, readCookie);
    const given = fieldsOf(consents.post.storage);
    const isChosen = given.type !== undefined || given.entries !== undefined;
    visitor.move(
      this.#chooseTypes(isChosen ? given : this.#running.options.storage)
    );
    const { discardPreConsentEvents, sendPageEvent, trackConsent } =
      consents.post;
    if (wasWaiting && discardPreConsentEvents && this.#evidence) {
      this.#evidence = collectEvidence(this.#setup.signal);
    }
    if (!delivery.queue.active) {
      if (discardPreConsentEvents) {
        delivery.queue.clear();
        destinations.clear();
      }
      delivery.queue.start();
    }
    const isDraining = this.#isDraining;
    if (!isDraining) {
      this.#work = this.#prepareDestinations();
    }
    // Buffered calls run first, but the event keeps the context of this moment.
    const context = this.#context.get();
    const send = (name: string, run: () => void) => {
      if (isDraining) {
        this.#buffer.push({ name, run });
      } else {
        run();
      }
    };
    if (trackConsent) {
      const call = parseTrack("Consent Management Interaction");
      send("track", () => this.#track(call, context));
    }
    if (sendPageEvent) {
      send("page", () => this.#page(parsePage(), context));
    }
  }

  #page(call: PageCall, context: Fields) {
    this.#leave("New page event");
    this.#add({ ...call, type: "page" }, context);
    if (this.#isAdBlocked && call.category !== blockedCategory) {
      this.#page(
        parsePage(
          blockedCategory,
          "ad-block page request",
          { path: "/ad-blocked" },
          this.#running?.options.sendAdblockPageOptions
        ),
        context
      );
    }
  }
  #track(call: TrackCall, context: Fields) {
    this.#leave(`New track event - ${String(call.name)}`);
    this.#add({ ...call, type: "track" }, context);
  }

  #add(call: Call, context: Fields) {
    if (!this.#services || this.#setup.signal.aborted) {
      return;
    }
    const { delivery, destinations, events, visitor } = this.#services;
    visitor.countEvent();
    const event = events.create(call, context);
    const sent = copy(event);
    sent.integrations = destinations.contribute(sent.integrations);
    if (this.#evidence) {
      sent.context = {
        ...fieldsOf(sent.context),
        agentEvidence: this.#evidence(),
      };
    }
    delivery.add(sent);
    destinations.add(event);
    const { callback: listener, type } = call;
    if (listener) {
      this.#call(
        () => listener(sent),
        `${type.charAt(0).toUpperCase()}${type.slice(1)}API`
      );
    }
  }
}
