import { ContextCancelation } from "./cancelation.js";
import { EventContext } from "./context.js";
import type { EventType, Integrations } from "./context.js";
import { applyDestinationMiddleware } from "./middleware.js";
import type { DestinationMiddleware } from "./middleware.js";
import type { Plugin, PluginType } from "./plugin.js";
import { untilAborted } from "./timing.js";
import { fieldsOf, isFields, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

/** Count one call to a destination, as the vendor's own metrics do. */
export const recordInvocation = (
  context: EventContext,
  detail: { failed?: boolean; integration: string; method: string },
  type: "action" | "classic" | undefined
) => {
  context.stats.increment(
    `analytics_js.integration.invoke${detail.failed ? ".error" : ""}`,
    1,
    [
      `method:${detail.method}`,
      `integration_name:${detail.integration}`,
      ...(type ? [`type:${type}`] : []),
    ]
  );
};

/** One device-mode destination that an account enabled. */
export interface RemotePlugin {
  creationName: string;
  name: string;
  settings: Fields;
}
/** Builds a destination from the settings that the account stores for it. */
export type PluginFactory<Client = object> = (
  settings: Fields
) =>
  | Plugin<Client>
  | Plugin<Client>[]
  | Promise<Plugin<Client> | Plugin<Client>[]>;

export const parseRemotePlugins = (value: Value): RemotePlugin[] =>
  (Array.isArray(value) ? value : []).flatMap((item) => {
    const { creationName, name, settings } = fieldsOf(item);
    return isText(creationName) && isText(name)
      ? [{ creationName, name, settings: fieldsOf(settings) }]
      : [];
  });

/** Add the vendor's middleware, readiness and counters to a destination. */
export class ActionDestination<Client> implements Plugin<Client> {
  readonly alternativeNames: string[];
  readonly name: string;
  readonly type: PluginType;
  readonly version = "1.0.0";
  readonly #action: Plugin<Client>;
  #loading: Promise<boolean> | undefined;
  readonly #middleware: DestinationMiddleware[] = [];
  readonly #settled = Promise.withResolvers<boolean>();

  readonly #signal: AbortSignal | undefined;

  /** After the signal aborts, the destination gets no more events. */
  constructor(name: string, action: Plugin<Client>, signal?: AbortSignal) {
    this.#signal = signal;
    this.name = name;
    this.#action = action;
    this.type = action.type;
    this.alternativeNames = [action.name];
  }

  readonly alias = (context: EventContext) => this.#send(context, "alias");
  readonly group = (context: EventContext) => this.#send(context, "group");
  readonly identify = (context: EventContext) =>
    this.#send(context, "identify");
  readonly page = (context: EventContext) => this.#send(context, "page");
  readonly screen = (context: EventContext) => this.#send(context, "screen");
  readonly track = (context: EventContext) => this.#send(context, "track");

  readonly addMiddleware = (...middleware: DestinationMiddleware[]) => {
    if (this.type === "destination") {
      this.#middleware.push(...middleware);
    }
  };
  readonly flush = async () => {
    if (this.#signal?.aborted) {
      return;
    }
    const flushing = this.#action.flush?.();
    if (flushing) {
      // A plugin can wait for a vendor that never answers. A refusal ends the wait.
      await (this.#signal ? untilAborted(this.#signal, flushing) : flushing);
    }
  };
  readonly isLoaded = () => this.#action.isLoaded();
  readonly ready = () => this.#settled.promise;
  readonly unload = (context: EventContext, client: Client) =>
    this.#action.unload?.(context, client);

  readonly load = async (context: EventContext, client: Client) => {
    this.#loading ??= this.#load(context, client);
    await this.#loading;
  };

  async #load(context: EventContext, client: Client) {
    const detail = { integration: this.#action.name, method: "load" };
    recordInvocation(context, detail, "action");
    try {
      await this.#action.load(context, client);
    } catch (error) {
      recordInvocation(context, { ...detail, failed: true }, "action");
      this.#settled.resolve(false);
      throw error;
    }
    this.#settled.resolve(true);
    return true;
  }

  async #transform(context: EventContext) {
    const event = await applyDestinationMiddleware(
      this.name,
      context.event,
      this.#middleware,
      this.#signal
    );
    return event
      ? new EventContext(event)
      : context.cancel(
          new ContextCancelation({
            reason: "dropped by destination middleware",
            retry: false,
          })
        );
  }

  async #send(context: EventContext, method: EventType) {
    if (!this.#action[method]) {
      return context;
    }
    const own =
      this.type === "destination" ? await this.#transform(context) : context;
    const detail = { integration: this.#action.name, method };
    try {
      if (!(await this.ready())) {
        throw new Error("The destination did not load");
      }
      // The visitor can refuse while the middleware or the load takes its time.
      if (this.#signal?.aborted) {
        return context;
      }
      recordInvocation(context, detail, "action");
      await this.#action[method](own);
    } catch (error) {
      recordInvocation(context, { ...detail, failed: true }, "action");
      throw error;
    }
    return context;
  }
}

const isDisabled = (integrations: Integrations, plugin: RemotePlugin) => {
  const own = integrations[plugin.creationName];
  const other = integrations[plugin.name];
  return (
    own === false ||
    other === false ||
    (integrations.All === false && !own && !other)
  );
};

/** Build the destinations that an account enabled and that the page supplies. */
export const createActionDestinations = async <Client>(
  plugins: readonly RemotePlugin[],
  factories: Record<string, PluginFactory<Client>>,
  integrations: Integrations,
  settings: Fields,
  signal?: AbortSignal
) => {
  const created = await Promise.all(
    plugins
      .filter((plugin) => !isDisabled(integrations, plugin))
      .map(async ({ creationName, name, settings: own }) => {
        const factory = factories[name] ?? factories[creationName];
        if (!factory) {
          console.warn(`No local plugin for the destination "${name}"`);
          return [];
        }
        if (signal?.aborted) {
          return [];
        }
        try {
          const actions = await factory({
            ...own,
            ...fieldsOf(settings[name]),
          });
          return [actions]
            .flat()
            .map(
              (action) => new ActionDestination(creationName, action, signal)
            );
        } catch (error) {
          console.warn("Failed to load Remote Plugin", error);
          return [];
        }
      })
  );
  return created.flat();
};

/** Merge the integration settings from the page into those of the account. */
export const mergeIntegrationSettings = (
  account: Fields,
  page: Integrations = {}
): Record<string, Fields> =>
  Object.fromEntries(
    Object.entries(account).map(([name, settings]) => {
      const own = page[name];
      return [
        name,
        { ...fieldsOf(settings), ...(isFields(own) ? own : undefined) },
      ];
    })
  );
