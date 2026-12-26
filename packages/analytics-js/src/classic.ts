import { ContextCancelation } from "./cancelation.js";
import type { EventContext, EventType, Integrations } from "./context.js";
import { recordInvocation } from "./destination.js";
import { Facade } from "./facade.js";
import { applyDestinationMiddleware } from "./middleware.js";
import type { DestinationMiddleware } from "./middleware.js";
import { blockAll, isPlanned, mergePlanned } from "./plan.js";
import type { Plugin } from "./plugin.js";
import { redelivery } from "./redelivery.js";
import { persistQueue, RetryQueue } from "./retry-queue.js";
import { isOffline } from "./timing.js";
import { fieldsOf, isFields, textOf } from "./values.js";
import type { Fields } from "./values.js";

/** An integration written for the first version of Analytics.js. */
export interface ClassicIntegration {
  _assumesPageview?: boolean;
  /** The client, set before initialize runs. */
  analytics?: object;
  initialize: () => void;
  invoke: (method: string, event: Facade) => Promise<void> | void;
  on: (event: "initialize", listener: () => void) => void;
  once: (event: "ready", listener: () => void) => void;
}
export type ClassicConstructor = new (settings: Fields) => ClassicIntegration;
type ClassicMethod = Exclude<EventType, "screen">;

export interface ClassicOptions {
  disableAutoISOConversion?: boolean | undefined;
  /** Keep waiting events in memory instead of in local storage. */
  memoryOnly?: boolean | undefined;
  /** The vendor's own destination. */
  own: string;
  /** The tracking plan for track calls. */
  plan?: Fields | undefined;
  /** Start of the names of persisted queues. */
  queuePrefix: string;
  signal: AbortSignal;
  /** Leave the kind of integration out of the counters. */
  untypedMetrics?: boolean | undefined;
}

/** Run a classic integration as a plugin. Early events wait until it is ready. */
export class ClassicDestination<
  Client extends object,
> implements Plugin<Client> {
  readonly name: string;
  readonly type = "destination";
  readonly version: string;
  readonly #create: ClassicConstructor;
  #initialized: boolean | undefined;
  readonly #kind: "classic" | undefined;
  readonly #initializing = Promise.withResolvers<boolean>();
  #integration: ClassicIntegration | undefined;
  readonly #middleware: DestinationMiddleware[] = [];
  readonly #options: ClassicOptions;
  readonly #queue: RetryQueue;
  #ready = false;
  readonly #readying = Promise.withResolvers<boolean>();
  readonly #schedule: () => void;
  readonly #settings: Fields;

  constructor(
    name: string,
    version: string,
    create: ClassicConstructor,
    settings: Fields,
    options: ClassicOptions
  ) {
    this.name = name;
    this.version = version;
    this.#create = create;
    const { type, ...rest } = settings;
    this.#settings = type === "browser" ? rest : settings;
    this.#options = options;
    this.#kind = options.untypedMetrics ? undefined : "classic";
    const { memoryOnly, queuePrefix, signal } = options;
    this.#queue = new RetryQueue(4, signal);
    this.#schedule = redelivery(this.#queue, this, {
      delay: () => Math.random() * 5000,
      isReady: () => !this.#mustWait(),
      signal,
    });
    if (!memoryOnly) {
      persistQueue(this.#queue, `${queuePrefix}dest-${name}`, signal);
    }
    if (this.#queue.todo) {
      this.#schedule();
    }
  }

  readonly alias = (context: EventContext) => this.#send(context, "alias");
  readonly group = (context: EventContext) => this.#send(context, "group");
  readonly identify = (context: EventContext) =>
    this.#send(context, "identify");
  readonly track = (context: EventContext) => this.#send(context, "track");
  readonly page = async (context: EventContext) => {
    if (this.#integration?._assumesPageview && !this.#initialized) {
      this.#integration.initialize();
    }
    await this.#initializing.promise;
    return await this.#send(context, "page");
  };

  readonly addMiddleware = (...middleware: DestinationMiddleware[]) => {
    this.#middleware.push(...middleware);
  };
  readonly isLoaded = () => this.#ready;
  readonly ready = async () => {
    await this.#initializing.promise;
    return this.#integration ? await this.#readying.promise : false;
  };

  readonly load = (context: EventContext, client: Client) => {
    if (this.#integration) {
      return;
    }
    const detail = { integration: this.name, method: "initialize" };
    const integration = new this.#create(this.#settings);
    integration.analytics = client;
    this.#integration = integration;
    integration.once("ready", () => {
      this.#ready = true;
      this.#readying.resolve(true);
    });
    integration.on("initialize", () => this.#settle(true));
    recordInvocation(context, detail, this.#kind);
    try {
      integration.initialize();
    } catch (error) {
      recordInvocation(context, { ...detail, failed: true }, this.#kind);
      this.#settle(false);
      throw error;
    }
  };

  #settle(initialized: boolean) {
    this.#initialized ??= initialized;
    this.#initializing.resolve(initialized);
  }

  #mustWait() {
    return isOffline() || !this.#ready || !this.#initialized;
  }

  /** Stop an event that the tracking plan turned off for this destination. */
  #checkPlan(context: EventContext) {
    const { plan } = this.#options;
    const name = context.event.event;
    if (!plan || !name) {
      return;
    }
    const entry = fieldsOf(plan[name]);
    const integrations = fieldsOf(entry.integrations);
    const planned = isPlanned(plan, entry);
    // The vendor's own destination still receives an event that is not planned.
    const { integrations: current } = context.event;
    context.updateEvent(
      "integrations",
      planned
        ? mergePlanned(current, integrations)
        : blockAll(current, this.#options.own)
    );
    if (!planned || (entry.enabled && integrations[this.name] === false)) {
      context.cancel(
        new ContextCancelation({
          reason: `Event ${name} disabled for integration ${this.name} in tracking plan`,
          retry: false,
          type: "Dropped by plan",
        })
      );
    }
  }

  async #send(context: EventContext, method: ClassicMethod) {
    const { signal } = this.#options;
    // A page event can have waited for the integration to start.
    if (signal.aborted) {
      return context;
    }
    if (method !== "page" && this.#mustWait()) {
      this.#queue.push(context);
      this.#schedule();
      return context;
    }
    this.#checkPlan(context);
    const event = await applyDestinationMiddleware(
      this.name,
      context.event,
      this.#middleware,
      signal
    );
    if (!event || signal.aborted) {
      return context;
    }
    const facade = new Facade(event, {
      traverse: !this.#options.disableAutoISOConversion,
    });
    const detail = { integration: this.name, method };
    recordInvocation(context, detail, this.#kind);
    try {
      await this.#integration?.invoke(method, facade);
    } catch (error) {
      recordInvocation(context, { ...detail, failed: true }, this.#kind);
      throw error;
    }
    return context;
  }
}

/** Whether an account runs an integration in the browser as a classic one. */
const runsInBrowser = (name: string, settings: Fields, own: string) => {
  const { bundlingStatus, type, versionSettings } = settings;
  const { componentTypes } = fieldsOf(versionSettings);
  return (
    !name.startsWith(own.split(".").at(0) ?? own) &&
    name !== "Iterable" &&
    bundlingStatus !== "unbundled" &&
    (type === "browser" ||
      (Array.isArray(componentTypes) && componentTypes.includes("browser")))
  );
};

/** Build the classic integrations that the account enabled and the page supplies. */
export const createClassicDestinations = <Client extends object>(
  sources: Record<string, ClassicConstructor>,
  account: Fields,
  integrations: Integrations,
  settings: Record<string, Fields>,
  options: ClassicOptions
) => {
  const names = new Set([
    ...Object.keys(account).filter((name) =>
      runsInBrowser(name, fieldsOf(account[name]), options.own)
    ),
    ...Object.keys(sources).filter(
      (name) => isFields(account[name]) || isFields(integrations[name])
    ),
  ]);
  return [...names].flatMap((name) => {
    const allowed = integrations[name] ?? integrations.All;
    if (allowed === false) {
      return [];
    }
    const create = sources[name];
    if (!create) {
      console.warn(`No local integration for the destination "${name}"`);
      return [];
    }
    const { override, version } = fieldsOf(
      fieldsOf(account[name]).versionSettings
    );
    return [
      new ClassicDestination<Client>(
        name,
        textOf(override) ?? textOf(version) ?? "latest",
        create,
        settings[name] ?? {},
        options
      ),
    ];
  });
};
