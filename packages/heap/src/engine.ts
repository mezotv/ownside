import { every } from "@ownside/core/client";
import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type {
  AdapterDependencies,
  EventSource,
} from "./adapter-dependencies.js";
import { Adapters } from "./adapters.js";
import { Autocapture, isScope } from "./autocapture.js";
import type { AutocaptureScope } from "./autocapture.js";
import { ClassicCookies } from "./classic.js";
import { ContentsquareLink } from "./contentsquare.js";
import { CookieJar } from "./cookies.js";
import { EventProperties } from "./event-properties.js";
import { forgetStored } from "./forget.js";
import { keepAurycSession, reportSetup } from "./housekeeping.js";
import { cleanProperties, cookieLifetime, newId } from "./limits.js";
import { Logger } from "./logger.js";
import type { Start } from "./messages.js";
import { Network } from "./network.js";
import { watchPageChanges } from "./page-changes.js";
import { Pipeline } from "./pipeline.js";
import { EventQueue } from "./queue.js";
import type { Settings } from "./settings.js";
import { snapshotDefinitions, snapshotProperties } from "./snapshots.js";
import { localStore, writableUntil } from "./stores.js";
import type { Store } from "./stores.js";
import { Telemetry } from "./telemetry.js";
import { Transformers } from "./transformers.js";
import { Visitor } from "./visitor.js";
import { extendAppSession } from "./web-view.js";

const eventInterval = 2000;
export interface EngineOptions {
  autocapture: AutocaptureScope;
  isTelemetryOn: boolean;
  signal: AbortSignal;
}
export type Task = () => void;

/** The parts of Heap for one page, and the order in which they start. */
export class Engine {
  readonly #options: EngineOptions;
  readonly #readyTasks: Task[] = [];
  readonly #stopping = new AbortController();
  readonly adapters: Adapters;
  readonly classic: ClassicCookies;
  readonly contentsquare: ContentsquareLink;
  readonly cookies: CookieJar;
  readonly local: Store;
  readonly logger = new Logger();
  readonly pipeline: Pipeline;
  readonly queue = new EventQueue();
  readonly telemetry: Telemetry;
  readonly transformers: Transformers;
  #network: Network | undefined;
  #visitor: Visitor | undefined;
  #eventProperties: EventProperties | undefined;
  envId = "";
  hints: Fields | undefined;
  isForgotten = false;
  isLeaving = false;
  isLoaded = false;
  isReady = false;
  isStopped = false;
  referrer: string | undefined;
  settings: Settings = {};
  constructor(options: EngineOptions) {
    this.#options = options;
    this.adapters = new Adapters(this);
    this.classic = new ClassicCookies(this);
    this.contentsquare = new ContentsquareLink(this);
    this.cookies = new CookieJar(() => this.settings, options.signal);
    this.local = writableUntil(options.signal, localStore);
    this.pipeline = new Pipeline(this);
    this.telemetry = new Telemetry(this);
    this.transformers = new Transformers(this);
    // The page can keep a client that consent or disposal has ended.
    options.signal.addEventListener("abort", () => this.#halt(), {
      once: true,
    });
  }
  get signal() {
    return this.#options.signal;
  }
  /** Aborts when tracking ends, also when only `stopTracking` ended it. */
  get stopSignal() {
    return this.#stopping.signal;
  }
  get isTelemetryOn() {
    return this.#options.isTelemetryOn;
  }
  get network() {
    this.#network ??= new Network(this);
    return this.#network;
  }
  get visitor() {
    this.#visitor ??= new Visitor(this);
    return this.#visitor;
  }
  get eventProperties() {
    this.#eventProperties ??= new EventProperties(this);
    return this.#eventProperties;
  }
  /** Begin once the settings are known. `runQueued` runs the calls of the page. */
  start(track: AdapterDependencies["track"], runQueued: Task) {
    const time = Date.now();
    this.isLoaded = true;
    this.network.schedule();
    every(this.signal, eventInterval, () => {
      if (this.pipeline.isAnnounced && !this.adapters.isBlocking) {
        this.pipeline.sendEvents(this.queue.take());
      }
    });
    this.classic.migrate();
    this.#moveStorage();
    this.#moveCookies();
    runQueued();
    if (this.isStopped) {
      return;
    }
    this.visitor.adopt();
    this.visitor.ensure({ time });
    this.adapters.start(this.#dependencies(track));
    this.#watch();
  }
  track(event: string, properties?: Fields, source?: string | EventSource) {
    const library = isFields(source)
      ? { ...source }
      : source && { name: source, platform: "web", version: "0.0.0" };
    const id = newId();
    this.queue.add({
      data: { id, time: Date.now() },
      id,
      info: {
        event,
        isAutotrack:
          event === "heap_autotrack" &&
          isFields(source) &&
          source.name === "autotrack",
        properties,
        source: library || undefined,
      },
      type: "core_track",
    });
  }
  /** Send waiting events through the pipeline now. */
  flushEvents() {
    if (this.isLoaded && !this.isStopped) {
      this.pipeline.releaseMetadata();
      this.pipeline.sendEvents(this.queue.take(Number.MAX_SAFE_INTEGER));
    }
  }
  createPageview(start?: Start) {
    if (!this.isLoaded) {
      return;
    }
    this.visitor.clearPage();
    this.adapters.runForPageview();
    this.visitor.ensurePageview(start);
  }
  /** Send everything that is known, because the page can go away. */
  leave() {
    if (this.isLoaded) {
      this.isLeaving = true;
      this.flushEvents();
      this.network.sendBeforeLeaving();
    }
  }
  whenReady(task: Task) {
    if (this.isReady) {
      task();
    } else {
      this.#readyTasks.push(task);
    }
  }
  /** Send waiting events and resolve after Heap replied. */
  async flush() {
    if (!this.isLoaded) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const finish = () => resolve(null);
    this.stopSignal.addEventListener("abort", finish, { once: true });
    this.whenReady(finish);
    await promise;
    this.stopSignal.removeEventListener("abort", finish);
    if (!this.isStopped) {
      this.flushEvents();
      await this.network.flush();
    }
  }
  /** Heap has received the first messages, so the calls that waited can run. */
  announced() {
    extendAppSession(this);
    reportSetup(this);
    this.isReady = true;
    for (const task of this.#readyTasks.splice(0)) {
      this.attempt(task);
    }
  }
  /** Run a function of the page. Its errors must not stop Heap. */
  attempt(task: Task) {
    try {
      task();
    } catch (error) {
      this.logger.warn("Heap: a queued call failed", {
        reason: String(error),
      });
    }
  }
  #halt() {
    this.isLoaded = false;
    this.isStopped = true;
    this.#stopping.abort();
  }
  stop(isForgotten = false) {
    // A request that ends now must already know that nothing may be stored.
    this.isForgotten ||= isForgotten;
    this.#halt();
    if (isForgotten) {
      if (this.envId) {
        this.eventProperties.clear();
      }
      this.forget();
    }
  }
  forget() {
    this.isForgotten = true;
    if (this.envId) {
      this.visitor.clear();
      this.eventProperties.remove();
      this.#network?.clear();
      this.classic.remove();
      forgetStored(this.envId);
    }
  }

  #dependencies(track: AdapterDependencies["track"]): AdapterDependencies {
    return {
      addPageviewProperties: (properties) =>
        this.addPageviewProperties(properties),
      addTransformerFn: (name, run, pipeline, isAsync = false) =>
        this.transformers.add({ isAsync, name, run }, pipeline),
      createNewPageview: (start) => this.createPageview(start),
      createNewSessionIfNeeded: () =>
        this.visitor.ensureSession({ time: Date.now() }),
      flushEventQueue: () => this.flushEvents(),
      flushQueueOnUnload: () => this.leave(),
      getConfig: () => this.settings,
      getSessionMetadata: () => ({
        envId: this.envId,
        ...this.visitor.record,
      }),
      getSnapshotDefinitions: (type, target) =>
        snapshotDefinitions(this, type, target),
      getSnapshotProperties: (definitions, event) =>
        snapshotProperties(this, definitions, event),
      logger: this.logger,
      markAdapterAsResolved: (name) => this.adapters.resolve(name),
      onReady: (task) => this.whenReady(task),
      queueCustomEvent: (event) =>
        new Autocapture(this, true).reportCustom(event),
      setReferrer: (url) => {
        this.referrer = url;
      },
      track,
      updateLastEventTime: (time) => {
        if (this.isLoaded && !this.visitor.isExpired()) {
          this.visitor.touch(time);
        }
      },
    };
  }
  addPageviewProperties(properties: Fields) {
    const cleaned = cleanProperties(properties, this.logger);
    const { visitor } = this;
    visitor.setPageProperties({ ...visitor.pageProperties, ...cleaned });
  }
  #watch() {
    const { signal } = this;
    const { autocapture } = this.#options;
    if (isScope(autocapture)) {
      new Autocapture(this, autocapture).start();
    }
    if (!this.settings.disablePageviewAutocapture) {
      watchPageChanges(this);
    }
    keepAurycSession(this);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") {
          this.isLeaving = false;
          this.network.schedule();
        } else if (!this.isLeaving) {
          this.leave();
        }
      },
      { capture: true, signal }
    );
  }
  /** The page can choose another place for the visitor than on earlier visits. */
  #moveStorage() {
    const { eventPropertiesStorage, metadataStorage } = this.settings;
    const other = (area: string | undefined) =>
      area === "localstorage" ? this.cookies : this.local;
    const former = new Visitor(this, other(metadataStorage));
    const formerTime = former.lastEventTime;
    const time = this.visitor.lastEventTime;
    if (formerTime && (!time || formerTime > time)) {
      this.visitor.update(former.record);
    }
    former.remove();
    const properties = new EventProperties(this, other(eventPropertiesStorage));
    this.eventProperties.add({
      ...properties.all,
      ...this.eventProperties.all,
    });
    properties.remove();
  }
  /** Move cookies when the page changes between its host and the whole site. */
  #moveCookies() {
    const wasRestricted = Boolean(this.visitor.record.restrict);
    const isRestricted = this.settings.restrictCookiesToSubdomain ?? false;
    const { site } = this.cookies;
    const { hostname } = location;
    if (wasRestricted === isRestricted || !site || hostname === site) {
      return;
    }
    const names = ["_hp5_meta", "_hp5_let", "_hp5_event_props"];
    for (const name of names.map((prefix) => `${prefix}.${this.envId}`)) {
      const value = this.cookies.get(name);
      if (value !== null) {
        this.cookies.set(name, value, { expires: cookieLifetime });
        this.cookies.set(name, "", {
          domain: isRestricted ? site : hostname,
          expires: -1,
        });
      }
    }
    this.visitor.markRestricted(isRestricted);
  }
}
