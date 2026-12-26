import { isCallable } from "@ownside/core/callable";
import { randomId } from "@ownside/core/crypto";
import type { Fields } from "@ownside/core/values";

import {
  eventAttributionPlugin,
  usesMethod,
  WebAttribution,
} from "./attribution.js";
import {
  createPageViews,
  firstPlugins,
  isOn,
  lastPlugins,
  optionsOf,
} from "./autocapture.js";
import { connectivityPlugin } from "./connectivity.js";
import { connectorOf, leaveConnector, removeConnector } from "./connector.js";
import type { Connector } from "./connector.js";
import { contextPlugin } from "./context.js";
import { Destination } from "./destination.js";
import { Diagnostics } from "./diagnostics.js";
import { libraryName, libraryVersion } from "./environment.js";
import {
  pending,
  sessionEnd,
  sessionStart,
  SpecialEventType,
} from "./events.js";
import type {
  AmplitudeEvent,
  EventOptions,
  Pending,
  Result,
} from "./events.js";
import { forgetStored } from "./forget.js";
import { applyOperations, Identify } from "./identify.js";
import { loadIdentity, readLinkIdentity } from "./identity.js";
import { ConsoleLogger, LogLevel } from "./logger.js";
import type { AmplitudeOptions, AttributionOptions } from "./options.js";
import type { IdentityChange, Plugin } from "./plugin.js";
import { RemoteConfigClient } from "./remote-config.js";
import { applyRemoteSettings } from "./remote-settings.js";
import type { Revenue } from "./revenue.js";
import { defaultInstance, Settings, wantsRemoteConfig } from "./settings.js";
import { memoryStore } from "./stores.js";
import { Timeline } from "./timeline.js";
import { createTransport } from "./transport.js";
import type { TransportOptions, TransportType } from "./transport.js";

type Work = () => Pending | Pending<Result[]> | undefined;
const newSession = -1;

/** One Amplitude project on this page, with the methods of Amplitude's browser SDK. */
export class Amplitude {
  readonly #signal: AbortSignal;
  readonly #timeline = new Timeline(this);
  #attribution: WebAttribution | undefined;
  #connector: Connector | undefined;
  #diagnostics: Diagnostics | undefined;
  #diagnosticsRate = 0;
  #events: (() => void)[] = [];
  #isInitializing = false;
  #isReady = false;
  #previousVisitor: IdentityChange = {};
  #settings: Settings | undefined;
  /** What the page passed to `init`. It is known before the settings are. */
  #started: { apiKey: string; options: AmplitudeOptions } | undefined;
  #userProperties: Fields | undefined;
  #work: Work[] = [];

  constructor(signal: AbortSignal = new AbortController().signal) {
    this.#signal = signal;
    signal.addEventListener(
      "abort",
      () => {
        this.#timeline.reset();
        this.#connector?.eventBridge.setEventReceiver(undefined);
        if (this.#connector) {
          leaveConnector(this.#instanceName, this.#connector, signal);
        }
      },
      { once: true }
    );
  }

  get #instanceName() {
    return this.#started?.options.instanceName || defaultInstance;
  }

  /** Start the project. The options can take the place of the user ID. */
  init(
    apiKey = "",
    userId?: AmplitudeOptions | string,
    options?: AmplitudeOptions
  ): Pending {
    const settings = userId instanceof Object ? userId : options;
    const user = userId instanceof Object ? userId.userId : userId;
    return pending(this.#init(apiKey, { ...settings, userId: user }));
  }

  async #init(apiKey: string, options: AmplitudeOptions) {
    if (this.#isInitializing) {
      return;
    }
    this.#started = { apiKey, options };
    if (this.#signal.aborted) {
      return;
    }
    this.#isInitializing = true;
    const logger = options.loggerProvider ?? new ConsoleLogger();
    if (!options.loggerProvider) {
      logger.enable(options.logLevel ?? LogLevel.Warn);
    }
    const zone = options.serverZone ?? "US";
    const remote = wantsRemoteConfig(options)
      ? new RemoteConfigClient(apiKey, {
          logger,
          serverUrl: options.remoteConfig?.serverUrl,
          signal: this.#signal,
          zone,
        })
      : undefined;
    const diagnostics = await this.#startDiagnostics(apiKey, options, remote);
    if (this.#signal.aborted) {
      return;
    }
    const settings = await this.#configure(apiKey, options);
    let latest: Fields | undefined;
    await remote?.subscribe("configs.analyticsSDK.browserSDK", (config) => {
      latest = config;
      if (config) {
        applyRemoteSettings(config, settings);
      }
    });
    logger.debug(`Remote configuration: ${JSON.stringify(latest)}`);
    if (this.#signal.aborted) {
      return;
    }
    settings.remoteConfigClient = remote;
    this.#settings = settings;
    this.#timeline.reset(settings.loggerProvider);
    await this.#runWork();
    this.#isReady = true;
    const attribution = await this.#startAttribution(settings);
    if (this.#signal.aborted) {
      return;
    }
    this.#startSession(settings);
    this.#connect(settings);
    await this.#addPlugins(
      this.#plugins(settings, attribution, diagnostics),
      settings
    );
    if (this.#signal.aborted) {
      return;
    }
    this.#isInitializing = false;
    for (const send of this.#events.splice(0)) {
      send();
    }
    this.#connector?.eventBridge.setEventReceiver(
      ({ eventProperties = {}, eventType }) => {
        const { time, ...properties } = eventProperties;
        const at = Number(time);
        this.track(
          eventType,
          properties,
          time !== undefined && at === time ? { time: at } : undefined
        );
      }
    );
  }

  async #startDiagnostics(
    apiKey: string,
    { enableDiagnostics = true, serverZone = "US" }: AmplitudeOptions,
    remote: RemoteConfigClient | undefined
  ) {
    let enabled = enableDiagnostics;
    let sampleRate = this.#diagnosticsRate;
    await remote?.subscribe("configs.diagnostics.browserSDK", (config) => {
      if (Number.isFinite(config?.sampleRate)) {
        sampleRate = Number(config?.sampleRate);
      }
      if (config?.enabled === true || config?.enabled === false) {
        ({ enabled } = config);
      }
    });
    const diagnostics = new Diagnostics({
      apiKey,
      enabled,
      sampleRate,
      signal: this.#signal,
      zone: serverZone,
    });
    diagnostics.setTag("library", `${libraryName}/${libraryVersion}`);
    diagnostics.setTag("user_agent", navigator.userAgent);
    this.#diagnostics = diagnostics;
    return diagnostics;
  }

  async #configure(apiKey: string, options: AmplitudeOptions) {
    const { cookieStorage, previous, remembered } = await loadIdentity(
      apiKey,
      options
    );
    this.#previousVisitor = previous;
    const settings = new Settings(apiKey, options, {
      cookieStorage,
      remembered,
      signal: this.#signal,
    });
    if (!(await settings.storageProvider.isEnabled())) {
      settings.loggerProvider.warn(
        "Storage provider is not enabled. Falling back to memory."
      );
      settings.storageProvider = memoryStore();
    }
    return settings;
  }

  /** Remember campaigns. Returns the options when attribution is on. */
  async #startAttribution(settings: Settings) {
    const { defaultTracking } = settings;
    if (!isOn(defaultTracking, "attribution")) {
      return;
    }
    const options = optionsOf(defaultTracking, "attribution") ?? {};
    if (usesMethod(options, "userProperty")) {
      const start = async () => {
        this.#attribution = new WebAttribution(options, settings);
        await this.#attribution.init();
      };
      if (settings.optOut) {
        this.#timeline.addOptOutListener(async (optOut) => {
          if (!optOut) {
            await start();
          }
        });
      }
      await start();
    }
    return options;
  }

  #startSession(settings: Settings) {
    const deferred =
      settings.deferredSessionId === newSession && !settings.optOut
        ? Date.now()
        : settings.deferredSessionId;
    this.setSessionId(
      settings.options.sessionId ??
        readLinkIdentity().sessionId ??
        deferred ??
        settings.sessionId
    );
    if (settings.optOut) {
      this.#timeline.addOptOutListener((optOut) => {
        const id = settings.deferredSessionId;
        if (!optOut && id) {
          this.setSessionId(id === newSession ? undefined : id);
        }
        return Promise.resolve();
      });
    }
  }

  #connect({ deviceId, instanceName, userId }: Settings) {
    this.#connector = connectorOf(instanceName, this.#signal);
    this.#connector.identityStore.setIdentity({ deviceId, userId });
  }
  #editIdentity({ instanceName }: Settings) {
    this.#connector = connectorOf(instanceName, this.#signal);
    return this.#connector.identityStore.editIdentity();
  }

  #plugins(
    settings: Settings,
    attribution: AttributionOptions | undefined,
    diagnostics: Diagnostics
  ): Plugin[] {
    const { customEnrichment } = settings.options;
    const showsPages = isOn(settings.defaultTracking, "pageViews");
    if (showsPages && settings.optOut) {
      this.#timeline.addOptOutListener(async (optOut) => {
        if (!optOut) {
          await this.#timeline.register(createPageViews(settings), settings);
        }
      });
    }
    return [
      ...(settings.offline === null ? [] : [connectivityPlugin()]),
      new Destination(settings, diagnostics),
      contextPlugin(settings),
      this.#identityPlugin(),
      ...firstPlugins(settings),
      ...(showsPages && !settings.optOut ? [createPageViews(settings)] : []),
      ...(attribution && usesMethod(attribution, "eventProperty")
        ? [eventAttributionPlugin(attribution)]
        : []),
      ...lastPlugins(settings, diagnostics),
      ...(isCallable(customEnrichment)
        ? [
            {
              execute: customEnrichment,
              name: "@amplitude/plugin-custom-enrichment-browser",
            },
          ]
        : []),
    ];
  }
  /** Tells Amplitude's other libraries about user properties. */
  #identityPlugin(): Plugin {
    return {
      execute: (event) => {
        if (event.user_properties) {
          this.#connector?.identityStore
            .editIdentity()
            .updateUserProperties(event.user_properties)
            .commit();
        }
        return event;
      },
      name: "identity",
      type: "before",
    };
  }
  async #addPlugins(
    [plugin, ...rest]: Plugin[],
    settings: Settings
  ): Promise<void> {
    if (plugin && !this.#signal.aborted) {
      await this.#timeline.register(plugin, settings);
      await this.#addPlugins(rest, settings);
    }
  }

  #later(task: () => void) {
    this.#work.push(() => {
      task();
      return pending(Promise.resolve());
    });
  }
  /** Run the calls that came before the options were known. */
  async #runWork(): Promise<void> {
    const task = this.#work.shift();
    if (task && !this.#signal.aborted) {
      await task()?.promise;
      await this.#runWork();
    }
  }

  track(
    event: string | AmplitudeEvent,
    properties?: Fields,
    options?: EventOptions
  ): Pending<Result> {
    const named = event instanceof Object ? event : { event_type: event };
    return this.#send({
      ...named,
      ...options,
      ...(properties && { event_properties: properties }),
    });
  }
  logEvent = this.track.bind(this);

  identify(changes: Identify, options?: EventOptions) {
    if (options?.user_id) {
      this.setUserId(options.user_id);
    }
    if (options?.device_id) {
      this.setDeviceId(options.device_id);
    }
    return this.#send({
      ...options,
      event_type: SpecialEventType.IDENTIFY,
      user_properties: changes.getUserProperties(),
    });
  }
  groupIdentify(
    type: string,
    name: string | string[],
    changes: Identify,
    options?: EventOptions
  ) {
    return this.#send({
      ...options,
      event_type: SpecialEventType.GROUP_IDENTIFY,
      group_properties: changes.getUserProperties(),
      groups: { [type]: name },
    });
  }
  setGroup(type: string, name: string | string[], options?: EventOptions) {
    return this.#send({
      ...options,
      event_type: SpecialEventType.IDENTIFY,
      groups: { [type]: name },
      user_properties: new Identify().set(type, name).getUserProperties(),
    });
  }
  revenue(purchase: Revenue, options?: EventOptions) {
    return this.#send({
      ...options,
      event_properties: purchase.getEventProperties(),
      event_type: SpecialEventType.REVENUE,
    });
  }
  add(plugin: Plugin): Pending {
    return this.#whenReady((settings) =>
      pending(this.#timeline.register(plugin, settings))
    );
  }
  remove(name: string): Pending {
    return this.#whenReady(() => pending(this.#timeline.deregister(name)));
  }
  flush(): Pending {
    return pending(this.#timeline.flush());
  }

  #whenReady(task: (settings: Settings) => Pending): Pending {
    if (this.#signal.aborted) {
      return pending(Promise.resolve());
    }
    if (this.#isReady && this.#settings) {
      return task(this.#settings);
    }
    this.#work.push(() => this.#settings && task(this.#settings));
    return pending(Promise.resolve());
  }

  #send(event: AmplitudeEvent): Pending<Result> {
    if (event.user_properties) {
      this.#userProperties = applyOperations(
        this.#userProperties ?? {},
        event.user_properties
      );
    }
    if (this.#isReady && this.#settings) {
      return pending(this.#process(event, this.#settings));
    }
    const { promise, resolve } = Promise.withResolvers<Result>();
    this.#events.push(async () => {
      if (this.#settings) {
        resolve(await this.#process(event, this.#settings));
      }
    });
    return pending(promise);
  }

  async #process(event: AmplitudeEvent, settings: Settings): Promise<Result> {
    if (this.#signal.aborted) {
      return { code: 0, event, message: "Amplitude was stopped" };
    }
    const { event_type: type, session_id: session } = event;
    const isOutside = session && session !== settings.sessionId;
    if (type !== sessionStart && type !== sessionEnd && !isOutside) {
      const now = Date.now();
      const { lastEventTime = now, sessionTimeout } = settings;
      if (
        now - lastEventTime > sessionTimeout ||
        this.#attribution?.startsSession
      ) {
        this.setSessionId(now);
      } else {
        this.#trackCampaign();
      }
    }
    if (settings.optOut) {
      return { code: 0, event, message: "Event skipped due to optOut config" };
    }
    if (type === SpecialEventType.IDENTIFY) {
      this.#timeline.onIdentityChanged({
        userProperties: this.#userProperties,
      });
    }
    const result = await this.#timeline.push(event);
    const { code, message } = result;
    if (code === 200) {
      settings.loggerProvider.log(message);
    } else if (code === 100) {
      settings.loggerProvider.warn(message);
    } else {
      settings.loggerProvider.error(message);
    }
    return result;
  }

  /** Returns the event when a campaign was waiting. */
  #trackCampaign(eventId?: number) {
    const attribution = this.#attribution;
    return attribution?.isPending
      ? this.track(attribution.takeEvent(eventId))
      : undefined;
  }

  getUserId() {
    return this.#settings?.userId;
  }
  setUserId(userId: string | undefined) {
    if (this.#signal.aborted) {
      return;
    }
    const settings = this.#settings;
    if (!settings) {
      this.#later(() => this.setUserId(userId));
    } else if (userId === undefined || userId !== settings.userId) {
      settings.userId = userId;
      this.#timeline.onIdentityChanged({ userId });
      this.#editIdentity(settings).setUserId(userId).commit();
    }
  }
  getDeviceId() {
    return this.#settings?.deviceId;
  }
  setDeviceId(deviceId: string) {
    if (this.#signal.aborted) {
      return;
    }
    const settings = this.#settings;
    if (!settings) {
      this.#later(() => this.setDeviceId(deviceId));
    } else if (deviceId !== settings.deviceId) {
      settings.deviceId = deviceId;
      this.#timeline.onIdentityChanged({ deviceId });
      this.#editIdentity(settings).setDeviceId(deviceId).commit();
    }
  }
  /** Continue as a new, unknown visitor. */
  reset() {
    this.setDeviceId(randomId());
    this.setUserId(undefined);
    this.#timeline.onReset();
  }
  getIdentity(): IdentityChange {
    return {
      deviceId: this.#settings?.deviceId,
      userId: this.#settings?.userId,
      userProperties: this.#userProperties,
    };
  }
  setIdentity(identity: IdentityChange) {
    if ("userId" in identity) {
      this.setUserId(identity.userId);
    }
    if (identity.deviceId) {
      this.setDeviceId(identity.deviceId);
    }
    if ("userProperties" in identity) {
      this.#userProperties = identity.userProperties;
      const changes = new Identify();
      for (const [name, value] of Object.entries(
        identity.userProperties ?? {}
      )) {
        changes.set(name, value);
      }
      this.identify(changes);
    }
  }

  getOptOut() {
    return this.#settings?.optOut;
  }
  setOptOut(optOut: boolean) {
    const settings = this.#settings;
    if (!settings || !this.#isReady) {
      this.#later(() => this.#changeOptOut(optOut));
    } else {
      this.#changeOptOut(optOut);
    }
  }
  #changeOptOut(optOut: boolean) {
    const settings = this.#settings;
    if (settings && settings.optOut !== optOut) {
      settings.optOut = Boolean(optOut);
      this.#timeline.onOptOutChanged(settings.optOut);
    }
  }

  getSessionId() {
    return this.#settings?.sessionId;
  }
  setSessionId(sessionId?: number): Pending<Result[]> {
    const settings = this.#settings;
    if (!settings) {
      this.#work.push(() => this.setSessionId(sessionId));
      return pending(Promise.resolve([]));
    }
    if (settings.optOut) {
      settings.deferredSessionId = sessionId ?? newSession;
      return pending(Promise.resolve([]));
    }
    const next = sessionId ?? Date.now();
    if (next === settings.sessionId) {
      return pending(Promise.resolve([]));
    }
    return pending(Promise.all(this.#startNext(next, settings)));
  }
  #startNext(next: number, settings: Settings) {
    const { lastEventId = -1, lastEventTime, sessionId: previous } = settings;
    const sent: Promise<Result>[] = [];
    const hasEvents = isOn(settings.defaultTracking, "sessions");
    let id = lastEventId + 1;
    this.#timeline.onSessionIdChanged(next);
    settings.sessionId = next;
    settings.lastEventTime = undefined;
    settings.pageCounter = 0;
    if (hasEvents) {
      if (previous && lastEventTime) {
        const { deviceId, userId } = this.#previousVisitor;
        const end = {
          device_id: deviceId,
          event_id: id,
          session_id: previous,
          time: lastEventTime + 1,
          user_id: userId,
        };
        sent.push(this.track(sessionEnd, undefined, end).promise);
        id += 1;
      }
      settings.lastEventTime = next;
    }
    const campaign = this.#trackCampaign(id);
    if (campaign) {
      sent.push(campaign.promise);
      id += 1;
    }
    if (settings.options.identify) {
      sent.push(this.identify(settings.options.identify).promise);
    }
    if (hasEvents) {
      const start = {
        event_id: id,
        // An expired session that the identify call replaced is no longer current.
        session_id: settings.sessionId,
        time: settings.lastEventTime,
      };
      sent.push(this.track(sessionStart, undefined, start).promise);
    }
    const { deviceId, userId } = settings;
    this.#previousVisitor = { deviceId, userId };
    return sent;
  }
  /** Count this moment as activity, so that the session continues. */
  extendSession() {
    if (this.#settings) {
      this.#settings.lastEventTime = Date.now();
    } else {
      this.#later(() => this.extendSession());
    }
  }
  setTransport(transport: TransportOptions | TransportType) {
    if (this.#settings) {
      this.#settings.transportProvider = createTransport(transport);
    } else {
      this.#later(() => this.setTransport(transport));
    }
  }
  /** The share of pages, from 0 to 1, that count what the SDK does. Call it before `init`. */
  _setDiagnosticsSampleRate(rate: number) {
    if (rate >= 0 && rate <= 1 && !this.#settings) {
      this.#diagnosticsRate = rate;
    }
  }

  /** Delete the visitor, the campaign, waiting events and stored settings from this browser. */
  forget() {
    this.#events = [];
    this.#work = [];
    this.#timeline.clear();
    this.#timeline.reset();
    if (!this.#started) {
      return;
    }
    // The settings may still be loading, so only use what the page passed.
    const { apiKey, options } = this.#started;
    const diagnostics = this.#diagnostics;
    forgetStored(apiKey, options, {
      forgetDiagnostics: diagnostics && (() => diagnostics.forget()),
      provider: this.#settings?.storageProvider,
    });
    if (this.#connector) {
      removeConnector(this.#instanceName, this.#connector);
    }
  }
}
