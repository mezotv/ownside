import { isCallable } from "@ownside/core/callable";
import { sha256Hex } from "@ownside/core/digests";
import { compact, isFields, isFlag, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { EventSource } from "./adapter-dependencies.js";
import type { Adapter, AdapterOptions } from "./adapters.js";
import { Engine } from "./engine.js";
import type { EngineOptions, Task } from "./engine.js";
import {
  byteLength,
  cleanProperties,
  isIdentity,
  longestName,
  longestValue,
  lowerEmail,
  shorten,
} from "./limits.js";
import { isLogLevel, storedLevel } from "./logger.js";
import type { LogLevel } from "./logger.js";
import { lookUp } from "./lookup.js";
import type { PageDetails } from "./messages.js";
import { addressOf } from "./page-facts.js";
import { replayId } from "./replay-links.js";
import { resolveSettings } from "./settings.js";
import type { HeapOptions, HeapServerConfig, Settings } from "./settings.js";
import { isTransformerPipeline } from "./transformers.js";
import type {
  Transformer,
  TransformerFunction,
  TransformerPipeline,
} from "./transformers.js";
import { webViewVisitor } from "./web-view.js";

/** Details of a page view that the page reports itself. */
export interface PageviewOptions {
  disableTextCapture?: boolean;
  previous_page?: string;
  properties?: Fields;
  source_properties?: Fields;
  title?: string;
  url?: string;
}
export type PathLifespan = "onNextPageviewOnly" | "userSession";
type Receive<Item> = (value: Item) => void;

const isShort = (value: Value) =>
  isText(value) && byteLength(value) <= longestValue;
const isSource = (source: string | EventSource) => {
  if (isText(source)) {
    return isShort(source);
  }
  const { name, platform, version } = source;
  return (
    isShort(name) && [platform, version].every((part) => !part || isShort(part))
  );
};
const hasOptedOut = ({ cookies }: Engine) =>
  Boolean(cookies.get("_cs_optout")) ||
  new URLSearchParams(location.search).has("_cs_optout") ||
  location.hash.includes("_cs_optout");

/** The methods of `window.heap`. They work without the object they belong to. */
export const createHeapApi = (options: EngineOptions) => {
  const engine = new Engine(options);
  const { logger } = engine;
  const early: { name: string; task: Task }[] = [];
  const whenLoaded = (name: string, task: Task) => {
    if (engine.isLoaded) {
      task();
    } else {
      early.push({ name, task });
    }
  };
  const refuse = (name: string) =>
    logger.warn(`heap.${name} was called with a value that Heap cannot use`);
  const restart = (identity?: string) => {
    engine.flushEvents();
    engine.visitor.clear();
    engine.visitor.ensureUser({ time: Date.now() }, identity);
  };
  const identifyAs = (value: string | number, comparison?: string) => {
    if (engine.envId && webViewVisitor(engine)) {
      return;
    }
    if (!isIdentity(value)) {
      refuse("identify");
      engine.telemetry.record("Obviously wrong identify call made", value);
      return;
    }
    if (engine.isStopped) {
      return;
    }
    if (!engine.isLoaded) {
      engine.whenReady(() => identifyAs(value, comparison));
      return;
    }
    const identity = shorten(lowerEmail(String(value)), longestName);
    const { identity: current } = engine.visitor;
    const own = shorten(comparison ?? String(value), longestName);
    if (
      !current ||
      current === identity ||
      current === own ||
      lowerEmail(current) === identity
    ) {
      engine.visitor.ensureSession({ time: Date.now() });
      engine.pipeline.identifyWhenAnnounced(identity);
    } else {
      engine.telemetry.record("resetIdentityTelemetry - identified user");
      restart(identity);
    }
  };
  const describePage = (details: PageviewOptions = {}): PageDetails => {
    const { disableTextCapture, properties, source_properties, title, url } =
      details;
    if (isFlag(disableTextCapture)) {
      engine.settings.privacy = {
        ...engine.settings.privacy,
        disableTextCapture,
      };
    }
    return compact({
      previous_page: details.previous_page || undefined,
      properties: properties && cleanProperties(properties, logger),
      source_properties:
        source_properties && cleanProperties(source_properties, logger),
      title: title && shorten(title, longestName),
      url: url ? addressOf(url, engine) : undefined,
    });
  };

  /** A page can stop Heap before it starts. */
  const runStops = () => {
    const stops = early.filter(({ name }) =>
      ["stopRecording", "stopTracking"].includes(name)
    );
    for (const stop of stops) {
      early.splice(early.indexOf(stop), 1);
      engine.attempt(stop.task);
    }
  };

  const heap = {
    addAdapter(adapter: Adapter, config?: AdapterOptions) {
      if (!isText(adapter?.name) || !isCallable(adapter.fn)) {
        refuse("addAdapter");
        return;
      }
      if (engine.adapters.add(adapter, config)) {
        const name = "registered custom adapter";
        engine.telemetry.sample(100, name, adapter.name);
      }
    },
    addEventProperties(properties: Fields) {
      if (!isFields(properties)) {
        refuse("addEventProperties");
        return;
      }
      whenLoaded("addEventProperties", () =>
        engine.eventProperties.add(cleanProperties(properties, logger))
      );
    },
    /** Does nothing, as in Heap. */
    addNetworkClient() {
      logger.debug("Heap has no use for a network client");
    },
    addPageviewProperties(properties: Fields) {
      if (!isFields(properties)) {
        refuse("addPageviewProperties");
        return;
      }
      whenLoaded("addPageviewProperties", () =>
        engine.addPageviewProperties(properties)
      );
    },
    addTransformer(transformer: Transformer, pipeline?: TransformerPipeline) {
      const isValid =
        isText(transformer?.name) &&
        isCallable(transformer.getTarget) &&
        isCallable(transformer.transform) &&
        isCallable(transformer.transformFn) &&
        (!pipeline || isTransformerPipeline(pipeline));
      if (!isValid) {
        refuse("addTransformer");
        return;
      }
      const { name, transformAndRelay } = transformer;
      engine.transformers.add(
        {
          isAsync: false,
          name,
          relay: transformAndRelay?.bind(transformer),
          run: (messages) => transformer.transform(messages),
        },
        pipeline
      );
    },
    addTransformerFn(
      name: string,
      transform: TransformerFunction,
      pipeline: TransformerPipeline = "general",
      isAsync = false
    ) {
      if (
        !name ||
        !isText(name) ||
        !isCallable(transform) ||
        !isTransformerPipeline(pipeline)
      ) {
        refuse("addTransformerFn");
        return;
      }
      engine.transformers.add({ isAsync, name, run: transform }, pipeline);
    },
    addUserProperties(properties: Fields) {
      if (!isFields(properties) || Object.keys(properties).length === 0) {
        refuse("addUserProperties");
      } else if (engine.isLoaded && engine.visitor.userId) {
        engine.pipeline.addUserProperties(properties);
      } else {
        engine.pipeline.addUserPropertiesWhenAnnounced(properties);
      }
    },
    appid: "",
    clearEventProperties() {
      whenLoaded("clearEventProperties", () => engine.eventProperties.clear());
    },
    clearPageviewProperties() {
      whenLoaded("clearPageviewProperties", () =>
        engine.visitor.setPageProperties({})
      );
    },
    config: engine.settings,
    getConfig: (): Settings => engine.settings,
    getIdentity(receive?: Receive<string | null>) {
      const identity = engine.visitor.identity || null;
      receive?.(identity);
      return identity;
    },
    getPageviewMetadata(receive?: Receive<Fields>) {
      const { pageviewId, pageviewProperties } = engine.visitor.record;
      const metadata = { pageviewId, pageviewProperties };
      receive?.(metadata);
      return metadata;
    },
    getReplayId: () => replayId(),
    getSessionId(receive?: Receive<string | null>) {
      if (engine.visitor.isExpired()) {
        receive?.(null);
        return null;
      }
      return lookUp(
        engine.signal,
        () => engine.visitor.hasSession,
        () => engine.visitor.sessionId ?? null,
        receive
      );
    },
    getUserId: (receive?: Receive<string | null>) =>
      lookUp(
        engine.signal,
        () => engine.visitor.hasUser,
        () => engine.visitor.userId ?? null,
        receive
      ),
    identify(identity: string | number) {
      identifyAs(identity);
    },
    /** Identify a visitor by the SHA-256 digest of the lowercase address. */
    async identifyHashed(identity: string | number) {
      // Heap hashes in the background, so later calls can run first.
      await Promise.resolve();
      if (!isIdentity(identity)) {
        refuse("identifyHashed");
        return;
      }
      const text = String(identity);
      identifyAs(sha256Hex(lowerEmail(text)), sha256Hex(text));
    },
    init(envId: string, config?: HeapOptions, server?: HeapServerConfig) {
      if (engine.isLoaded || engine.signal.aborted) {
        return;
      }
      const level = isText(envId) ? storedLevel(envId) : undefined;
      if (level || config?.logLevel) {
        logger.setLevel(level ?? config?.logLevel ?? "none");
      }
      if (!envId || !isText(envId)) {
        logger.error("heap.init was called without an environment ID");
        return;
      }
      engine.settings = resolveSettings(config, server);
      engine.envId = envId;
      if (!engine.visitor.canStore()) {
        logger.warn("Heap cannot store anything on this page");
        return;
      }
      runStops();
      if (engine.isStopped || hasOptedOut(engine)) {
        logger.warn("Heap is turned off for this visitor");
        return;
      }
      heap.appid = envId;
      heap.config = engine.settings;
      heap.loaded = true;
      try {
        engine.start(heap.track, () => {
          for (const { task } of early.splice(0)) {
            engine.attempt(task);
          }
        });
      } catch (error) {
        heap.loaded = false;
        engine.isLoaded = false;
        logger.error("Heap could not start", { reason: String(error) });
      }
    },
    loaded: false,
    markAdapterAsResolved(name: string) {
      if (name && isText(name)) {
        engine.adapters.resolve(name);
      } else {
        refuse("markAdapterAsResolved");
      }
    },
    onReady(task: Task) {
      engine.whenReady(task);
    },
    removeEventProperty(name: string) {
      if (isText(name)) {
        whenLoaded("removeEventProperty", () =>
          engine.eventProperties.removeOne(name)
        );
      } else {
        refuse("removeEventProperty");
      }
    },
    removePageviewProperty(name: string) {
      if (!isText(name)) {
        refuse("removePageviewProperty");
        return;
      }
      whenLoaded("removePageviewProperty", () => {
        const { [name]: _removed, ...rest } = engine.visitor.pageProperties;
        engine.visitor.setPageProperties(rest);
      });
    },
    removeTransformer(name: string) {
      if (name && isText(name)) {
        engine.transformers.remove(name);
      } else {
        refuse("removeTransformer");
      }
    },
    resetIdentity() {
      if (engine.isStopped || (engine.envId && webViewVisitor(engine))) {
        return;
      }
      if (!engine.isLoaded) {
        engine.whenReady(() => heap.resetIdentity());
        return;
      }
      const { identity } = engine.visitor;
      const kind = identity ? "identified" : "anonymous";
      engine.telemetry.record(`resetIdentityTelemetry - ${kind} user`);
      if (identity) {
        restart();
      }
    },
    resetTransformers() {
      engine.transformers.reset();
    },
    setLogLevel(level: LogLevel) {
      if (isLogLevel(level)) {
        logger.setLevel(level, heap.appid);
      }
    },
    /** Report another address than the one in the browser. */
    setPath(path: string, lifespan: PathLifespan = "userSession") {
      const isKnown = ["onNextPageviewOnly", "userSession"].includes(lifespan);
      if (!isText(path) || !isKnown) {
        refuse("setPath");
        return;
      }
      whenLoaded("setPath", () => {
        const { hash, path: pathname, query } = addressOf(path, engine) ?? {};
        if (pathname) {
          engine.visitor.update({
            setPath: { hash, lifespan, path: pathname, query },
          });
        }
      });
    },
    /** Does nothing, as in Heap. */
    startRecording() {
      logger.debug("Heap starts recordings on its own");
    },
    /** Does nothing, as in Heap. */
    stopRecording() {
      logger.debug("Heap stops recordings on its own");
    },
    /** Stop for the rest of the page. True also deletes what Heap stored. */
    stopTracking(isForgotten = false) {
      heap.loaded = false;
      engine.stop(isForgotten);
    },
    track(event: string, properties?: Fields, source?: string | EventSource) {
      const isAutomatic =
        event === "heap_autotrack" &&
        !isText(source) &&
        source?.name === "autotrack";
      const isValid =
        (!event || isShort(event)) &&
        (!properties || isFields(properties)) &&
        (!source || isSource(source));
      if (isAutomatic || isValid) {
        engine.track(event, properties, source);
      } else {
        refuse("track");
      }
    },
    trackPageview(details?: PageviewOptions) {
      if (!engine.isReady) {
        engine.whenReady(() => heap.trackPageview(details));
        return;
      }
      engine.flushEvents();
      const pageviewInfo = describePage(details);
      const start = { pageviewInfo, time: Date.now() };
      engine.visitor.ensureUser(start);
      engine.visitor.ensureSession(start);
      engine.createPageview(start);
    },
  };
  /** Calls that the page made before Heap was there. */
  const queueCall = (name: string, call: () => void) => {
    const waitsForReady = ["addUserProperties", "identify", "onReady"];
    if (waitsForReady.includes(name)) {
      engine.whenReady(call);
    } else {
      early.push({ name, task: call });
    }
  };
  return { engine, heap, queueCall };
};
