import {
  parseAlias,
  parseIdentity,
  parsePage,
  parseTrack,
  splitPage,
} from "./arguments.js";
import type {
  AliasArguments,
  Argument,
  EventCallback,
  IdentityArguments,
  IdentityParser,
  PageArguments,
  TrackArguments,
} from "./arguments.js";
import type { Failure } from "./cancelation.js";
import { EventContext } from "./context.js";
import type {
  AnalyticsEvent,
  EventType,
  Integrations,
  Meter,
} from "./context.js";
import { Emitter } from "./emitter.js";
import { aliasFields, createEvent, pageFields } from "./events.js";
import type { EventDraft, EventRules } from "./events.js";
import { Identity } from "./identity.js";
import type {
  Id,
  IdentityKeys,
  IdentityOptions,
  IdentityRules,
} from "./identity.js";
import { trackForms, trackLinks } from "./links.js";
import type { Elements } from "./links.js";
import { sourceMiddlewarePlugin } from "./middleware.js";
import type { DestinationMiddleware, SourceMiddleware } from "./middleware.js";
import { Pipeline } from "./pipeline.js";
import type { PipelineOptions } from "./pipeline.js";
import type { Plugin } from "./plugin.js";
import { readQueryCalls } from "./query.js";
import type { QueryPatterns } from "./query.js";
import { persistQueue, RetryQueue } from "./retry-queue.js";
import { createStores, LayeredStorage } from "./stores.js";
import type { CookieOptions, StoreName } from "./stores.js";
import { isOffline, pause, untilAborted, within } from "./timing.js";
import { fieldsOf, isCallable, textOf } from "./values.js";
import type { Fields, Value } from "./values.js";
import type { VideoPlugins } from "./videos.js";

/** What the page can set for a client. */
export interface ClientOptions {
  cookie?: CookieOptions;
  /** Keep identifiers and waiting events in memory only. */
  disableClientPersistence?: boolean;
  group?: IdentityOptions;
  integrations?: Integrations;
  /** Retry failed deliveries. The account decides when this is left out. */
  retryQueue?: boolean;
  storage?: { stores: StoreName[] };
  user?: IdentityOptions;
  /** Read ajs_ parameters from the address, or check them with patterns. */
  useQueryString?: boolean | QueryPatterns;
}
/** Everything that differs between vendors built on the same client. */
export interface ClientProfile {
  /** Attempts per event while retries are on. */
  attempts?: number;
  /** Add to a new event what the vendor tracks next to the user. */
  complete?: (event: AnalyticsEvent) => void;
  /** Groups share the anonymous identifier with users in most versions. */
  groupKeys: IdentityKeys;
  /** The rules of the user apply when this is left out. */
  groupRules?: IdentityRules;
  /** The vendor's own destination, which "All: false" does not turn off. */
  own: string;
  parseIdentity?: IdentityParser;
  parsePage?: typeof parsePage;
  pipeline?: PipelineOptions;
  /** Start of the names of persisted queues. It defaults to the write key. */
  queuePrefix?: string;
  rules: EventRules;
  userKeys: IdentityKeys;
  userRules?: IdentityRules;
  /** Check a new event. A thrown error rejects the call. */
  validate?: (event: AnalyticsEvent) => void;
  version: string;
}
export interface ClientSetup {
  account: Fields;
  cdnURL?: string | undefined;
  meter?: Meter | undefined;
  options: ClientOptions;
  profile: ClientProfile;
  signal: AbortSignal;
  writeKey: string;
}

type Emitted = Value;
export interface ClientEvents {
  alias: [to: Emitted, from: Emitted, options: Emitted];
  dispatch_start: [context: EventContext];
  error: [
    details: { code: string; ctx?: EventContext | undefined; reason: Failure },
  ];
  group: [id: Emitted, traits: Emitted, options: Emitted];
  identify: [id: Emitted, traits: Emitted, options: Emitted];
  initialize: [settings: object, options: ClientOptions];
  page: [
    category: Emitted,
    name: Emitted,
    properties: Emitted,
    options: Emitted,
  ];
  reset: [];
  screen: ClientEvents["page"];
  track: [name: Emitted, properties: Emitted, options: Emitted];
}
/** A destination that runs middleware of its own. */
interface MiddlewareTarget {
  addMiddleware: (...middleware: DestinationMiddleware[]) => void;
}
interface HostedPlugin {
  metadata?: { apiHost?: string };
}
type Callable = (...values: Argument[]) => Argument | object | undefined;

const notice =
  "This is being deprecated and will be not be available in future releases of Analytics JS";
const warn = () => console.warn(notice);
const report = (error: Error) => console.error(error);

const openMethods = (client: AnalyticsClient) => {
  const target: object = client;
  // SAFETY: Snippets name methods with text. The caller rejects other members.
  return target as Record<string, Callable | undefined>;
};

/** The object that a page calls once the vendor's settings are known. */
export class AnalyticsClient extends Emitter<ClientEvents> {
  initialized = false;
  readonly integrations: Integrations;
  readonly options: ClientOptions;
  readonly queue: Pipeline<AnalyticsClient>;
  readonly settings: {
    readonly apiHost: string | undefined;
    cdnSettings: Fields;
    cdnURL: string | undefined;
    timeout: number;
    writeKey: string;
  };
  readonly signal: AbortSignal;
  readonly storage: LayeredStorage;
  /** Player classes for videos, when the account enables them. */
  videoPlugins: VideoPlugins | undefined;
  readonly #meter: Meter | undefined;
  readonly #profile: ClientProfile;
  #debug = false;
  readonly #group: Identity;
  readonly #user: Identity;

  constructor({
    account,
    cdnURL,
    meter,
    options,
    profile,
    signal,
    writeKey,
  }: ClientSetup) {
    super();
    this.options = options;
    this.integrations = options.integrations ?? {};
    this.signal = signal;
    this.#meter = meter;
    this.#profile = profile;
    const { cookie, disableClientPersistence = false, storage } = options;
    const queue = new RetryQueue(
      options.retryQueue ? (profile.attempts ?? 10) : 1,
      signal
    );
    if (!disableClientPersistence) {
      const prefix = profile.queuePrefix ?? `${writeKey}:`;
      persistQueue(queue, `${prefix}event-queue`, signal, meter);
    }
    const pipeline = new Pipeline<AnalyticsClient>(
      queue,
      profile.own,
      signal,
      profile.pipeline
    );
    this.queue = pipeline;
    this.settings = {
      get apiHost() {
        const own = pipeline.plugins.find(({ name }) => name === profile.own);
        // SAFETY: Only the vendor's own destination has this name.
        const hosted = own as HostedPlugin | undefined;
        return hosted?.metadata?.apiHost;
      },
      cdnSettings: account,
      cdnURL,
      timeout: 300,
      writeKey,
    };
    this.storage = new LayeredStorage(
      createStores(
        disableClientPersistence
          ? ["memory"]
          : (storage?.stores ?? ["localStorage", "cookie", "memory"]),
        cookie
      ),
      signal
    );
    const shared: IdentityOptions = { persist: !disableClientPersistence };
    if (storage) {
      shared.storage = storage;
    }
    this.#user = new Identity(
      profile.userKeys,
      { ...shared, ...options.user },
      cookie,
      { ...profile.userRules, signal }
    );
    this.#group = new Identity(
      profile.groupKeys,
      { ...shared, ...options.group },
      cookie,
      { ...(profile.groupRules ?? profile.userRules), signal }
    );
    signal.addEventListener("abort", () => this.removeListeners(), {
      once: true,
    });
  }

  get VERSION() {
    return this.#profile.version;
  }

  readonly track = (...values: TrackArguments) => this.send("track", values);
  readonly page = (...values: PageArguments) => this.send("page", values);
  readonly screen = (...values: PageArguments) => this.send("screen", values);
  readonly identify = (...values: IdentityArguments) =>
    this.send("identify", values);
  readonly alias = (...values: AliasArguments) => this.send("alias", values);
  readonly user = () => this.#user;
  readonly setAnonymousId = (id?: Id) => this.#user.anonymousId(id);

  readonly reset = () => {
    this.#user.reset();
    this.#group.reset();
    this.emit("reset");
  };

  /** Without arguments, the stored group. Otherwise a group event. */
  group(): Identity;
  group(...values: IdentityArguments): Promise<EventContext>;
  group(...values: IdentityArguments) {
    return values.length ? this.send("group", values) : this.#group;
  }

  /** Read one call, create its event and deliver it. */
  readonly send = async (
    type: EventType,
    values: readonly Argument[]
  ): Promise<EventContext> => {
    const { page, values: rest } = splitPage(values);
    switch (type) {
      case "track": {
        const { listener, name, options, properties } = parseTrack(rest);
        const fields = { event: name, properties };
        const event = this.#create({ fields, options, page, type });
        const context = await this.#dispatch(event, listener);
        const { event: sent } = context;
        this.emit("track", name, sent.properties, sent.options);
        return context;
      }
      case "alias": {
        const { from, listener, options, to } = parseAlias(rest);
        const fields = aliasFields(to, from);
        const event = this.#create({ fields, options, page, type });
        const context = await this.#dispatch(event, listener);
        this.emit("alias", to, from, context.event.options);
        return context;
      }
      case "group":
      case "identify": {
        return await this.#identify(type, rest, page);
      }
      default: {
        const parse = this.#profile.parsePage ?? parsePage;
        const { category, listener, name, options, properties } = parse(rest);
        const fields = pageFields(type, category, name, properties);
        const event = this.#create({ fields, options, page, type });
        const context = await this.#dispatch(event, listener);
        const { event: sent } = context;
        this.emit(type, category, name, sent.properties, sent.options);
        return context;
      }
    }
  };

  /** Call a method by name, as snippets record it. */
  readonly invoke = (name: string, values: readonly Argument[]) => {
    const methods = openMethods(this);
    return isCallable<Callable>(methods[name])
      ? methods[name](...values)
      : undefined;
  };
  readonly push = ([name, ...values]: [string, ...Argument[]]) => {
    this.invoke(name, values);
  };

  readonly trackLink = <Item extends Element>(
    elements: Elements<Item>,
    event: string | ((element: Item) => string),
    properties?: Fields | ((element: Item) => Fields),
    options: Fields = {}
  ) => {
    trackLinks(elements, event, properties, options, this.#tracking());
    return Promise.resolve(this);
  };
  readonly trackClick = this.trackLink;
  readonly trackForm = (
    forms: Elements<HTMLFormElement>,
    event: string | ((form: HTMLFormElement) => string),
    properties?: Fields | ((form: HTMLFormElement) => Fields),
    options: Fields = {}
  ) => {
    trackForms(forms, event, properties, options, this.#tracking());
    return Promise.resolve(this);
  };
  readonly trackSubmit = this.trackForm;

  /** A context for work that belongs to no event. */
  readonly systemContext = () =>
    new EventContext(
      {
        context: {},
        event: "system",
        integrations: {},
        messageId: "system",
        type: "track",
      },
      undefined,
      this.#meter
    );
  readonly register = async (...plugins: Plugin<AnalyticsClient>[]) => {
    const context = this.systemContext();
    await Promise.all(
      plugins.map((plugin) => this.queue.register(context, plugin, this))
    );
    return context;
  };
  readonly deregister = async (...names: string[]) => {
    const context = this.systemContext();
    await Promise.all(
      names.map(async (wanted) => {
        const plugin = this.queue.plugins.find(({ name }) => name === wanted);
        if (!plugin) {
          context.log("warn", `plugin ${wanted} not found`);
          return;
        }
        await this.queue.deregister(context, plugin, this);
      })
    );
    return context;
  };
  readonly addSourceMiddleware = async (middleware: SourceMiddleware) => {
    await this.queue.criticalTasks.run(async () => {
      const destinations = this.queue.plugins
        .filter(({ type }) => type === "destination")
        .map(({ name }) => [name, true]);
      await this.register(
        sourceMiddlewarePlugin(middleware, Object.fromEntries(destinations))
      );
    });
    return this;
  };
  readonly addDestinationMiddleware = (
    integration: string,
    ...middleware: DestinationMiddleware[]
  ) => {
    const wanted = integration.toLowerCase();
    for (const plugin of this.queue.plugins) {
      if (
        plugin.type === "destination" &&
        "addMiddleware" in plugin &&
        (wanted === "*" || plugin.name.toLowerCase() === wanted)
      ) {
        // SAFETY: Only wrapped destinations have this method.
        const target = plugin as Plugin<AnalyticsClient> & MiddlewareTarget;
        target.addMiddleware(...middleware);
      }
    }
    return Promise.resolve(this);
  };

  /** Wait until every destination is ready. */
  readonly ready = async (
    listener?: (results: (boolean | undefined)[]) => void
  ) => {
    const results = await Promise.all(
      this.queue.plugins.map((plugin) => plugin.ready?.())
    );
    listener?.(results);
    return results;
  };

  /** Run the calls that an address contains. */
  readonly queryString = async (address: string): Promise<EventContext[]> => {
    const { useQueryString } = this.options;
    if (useQueryString === false) {
      return [];
    }
    const { anonymousId, event, user } = readQueryCalls(
      address,
      useQueryString === true ? undefined : useQueryString
    );
    if (anonymousId) {
      this.setAnonymousId(anonymousId);
    }
    return await Promise.all([
      ...(user ? [this.identify(user.id, user.traits)] : []),
      ...(event ? [this.track(event.name, event.properties)] : []),
    ]);
  };

  readonly debug = (enabled: boolean) => {
    if (!enabled) {
      try {
        localStorage.removeItem("debug");
      } catch {
        // The browser can deny storage.
      }
    }
    this.#debug = enabled;
    return this;
  };
  readonly timeout = (limit: number) => {
    this.settings.timeout = limit;
  };
  readonly use = (plugin: (client: this) => void) => {
    plugin(this);
    return this;
  };

  /** Wait until no event is queued for delivery, then send open batches. */
  readonly flush = async () => {
    await this.queue.idle();
    if (!this.signal.aborted) {
      await untilAborted(
        this.signal,
        Promise.all(this.queue.plugins.map((plugin) => plugin.flush?.()))
      );
    }
  };

  // The members below exist for code that was written for the first version.
  get Integrations() {
    warn();
    const names = this.queue.plugins
      .filter(({ type }) => type === "destination")
      .map(({ name }) => name);
    const page: object = window;
    // SAFETY: Classic integrations register themselves under these names.
    const host = page as Record<string, { Integration?: object } | undefined>;
    return Object.fromEntries(
      names.flatMap((name) => {
        const key = name.toLowerCase().replace(".", "").split(" ").join("-");
        const found = host[`${key}Integration`];
        return found ? [[name, found.Integration ?? found]] : [];
      })
    );
  }
  get failedInitializations() {
    warn();
    return this.queue.failedInitializations;
  }
  get plugins() {
    warn();
    return this.videoPlugins ?? {};
  }
  readonly initialize = () => {
    warn();
    return Promise.resolve(this);
  };
  readonly init = this.initialize;
  readonly pageview = async (path: string) => {
    warn();
    await this.page({ path });
    return this;
  };
  readonly normalize = ({ options, type, ...fields }: AnalyticsEvent) => {
    warn();
    return this.#create({ fields, options: fieldsOf(options), type });
  };
  /** The installer replaces this with a function that puts the old global back. */
  restoreGlobal: (() => void) | undefined;
  readonly noConflict = () => {
    warn();
    this.restoreGlobal?.();
    return this;
  };
  readonly log = warn;
  readonly addIntegrationMiddleware = warn;
  readonly listeners = warn;
  readonly addEventListener = warn;
  readonly removeAllListeners = warn;
  readonly removeListener = warn;
  readonly removeEventListener = warn;
  readonly hasListeners = warn;
  readonly add = warn;
  readonly addIntegration = warn;

  async #identify(
    type: "group" | "identify",
    values: readonly Argument[],
    page: EventDraft["page"]
  ) {
    const identity = type === "group" ? this.#group : this.#user;
    const parse = this.#profile.parseIdentity ?? parseIdentity;
    const { id, listener, options, traits } = parse(values, identity.id);
    identity.identify(id, traits);
    const fields: Fields = {
      [type === "group" ? "groupId" : "userId"]: identity.id(),
      traits: identity.traits(),
    };
    const event = this.#create({ fields, options, page, type });
    const context = await this.#dispatch(event, listener);
    const { event: sent } = context;
    this.emit(
      type,
      textOf(type === "group" ? sent.groupId : sent.userId),
      sent.traits,
      sent.options
    );
    return context;
  }

  #create(draft: EventDraft) {
    const { complete, rules, validate } = this.#profile;
    const event = createEvent(draft, this.#user, this.integrations, rules);
    validate?.(event);
    complete?.(event);
    return event;
  }

  #tracking() {
    return {
      send: async (
        event: string,
        properties: Fields | undefined,
        options: Fields
      ) => {
        try {
          await within(
            this.send("track", [event, properties, options]),
            this.settings.timeout
          );
        } catch (error) {
          report(error instanceof Error ? error : new Error(String(error)));
        }
      },
      signal: this.signal,
    };
  }

  async #dispatch(event: AnalyticsEvent, listener?: EventCallback) {
    const context = new EventContext(event, undefined, this.#meter);
    context.stats.increment("analytics_js.invoke", 1, [event.type]);
    if (isOffline() && !this.options.retryQueue) {
      return context;
    }
    this.emit("dispatch_start", context);
    const start = Date.now();
    const sent = await (this.queue.sendsDirectly()
      ? this.queue.dispatchSingle(context)
      : this.queue.dispatch(context));
    if (listener) {
      const remaining = this.settings.timeout - (Date.now() - start);
      await this.#notify(sent, listener, Math.max(remaining, 0));
    }
    if (this.#debug) {
      sent.flush();
    }
    return sent;
  }

  /** Run the callback of an event. Its failure never reaches the caller. */
  async #notify(context: EventContext, listener: EventCallback, delay: number) {
    if (!(await pause(this.signal, delay))) {
      return;
    }
    const run = async () => {
      await listener(context);
    };
    try {
      await within(run(), 1000);
    } catch (error) {
      context.log("warn", "Callback Error", { error: String(error) });
      context.stats.increment("callback_error");
    }
  }
}
