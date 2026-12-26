import { quietly } from "@ownside/core/async";
import { randomId } from "@ownside/core/crypto";

import type { ClientApi } from "./api.js";
import type { AmplitudeEvent, Result } from "./events.js";
import type { Logger } from "./logger.js";
import type { EventPlugin, IdentityChange, Plugin } from "./plugin.js";
import type { Settings } from "./settings.js";

interface Entry {
  event: AmplitudeEvent;
  resolve: (result: Result) => void;
}
type OptOutListener = (optOut: boolean) => Promise<void>;

/** Runs every event through the plugins, one event at a time. */
export class Timeline {
  readonly #client: ClientApi;
  #busy = false;
  #logger: Logger | undefined;
  #optOutListeners: OptOutListener[] = [];
  #plugins: Plugin[] = [];
  #queue: Entry[] = [];
  readonly #registered = new Map<string, symbol>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(client: ClientApi) {
    this.#client = client;
  }

  get plugins(): readonly Plugin[] {
    return this.#plugins;
  }

  /** Remove every plugin and start with another logger. */
  async reset(logger?: Logger) {
    clearTimeout(this.#timer);
    const plugins = this.#plugins;
    this.#logger = logger;
    this.#busy = false;
    this.#optOutListeners = [];
    this.#plugins = [];
    this.#registered.clear();
    await Promise.all(plugins.map((plugin) => plugin.teardown?.()));
  }

  /** Forget events that no plugin has seen. */
  clear() {
    this.#queue = [];
  }

  async register(plugin: Plugin, settings: Settings) {
    if (plugin.name === undefined) {
      plugin.name = randomId();
      this.#logger?.warn(
        `Plugin name is undefined. Generated the name ${plugin.name}. Set a name to prevent the plugin from being added several times.`
      );
    }
    const { name } = plugin;
    if (this.#registered.has(name)) {
      this.#logger?.warn(
        `Plugin with name ${name} already exists, skipping registration`
      );
      return;
    }
    const registration = Symbol(name);
    this.#registered.set(name, registration);
    await plugin.setup?.(settings, this.#client);
    // The plugin may have been removed during its setup.
    if (this.#registered.get(name) === registration) {
      this.#plugins.push(plugin);
    } else {
      await plugin.teardown?.();
    }
  }

  async deregister(name: string) {
    this.#registered.delete(name);
    const plugin = this.#plugins.find((item) => item.name === name);
    if (!plugin) {
      this.#logger?.warn(
        `Plugin with name ${name} does not exist, skipping deregistration`
      );
      return;
    }
    this.#plugins = this.#plugins.filter((item) => item !== plugin);
    await plugin.teardown?.();
  }

  push(event: AmplitudeEvent) {
    const { promise, resolve } = Promise.withResolvers<Result>();
    this.#queue.push({ event, resolve });
    this.#schedule();
    return promise;
  }

  async flush() {
    const waiting = this.#queue;
    this.#queue = [];
    await Promise.all(waiting.map((entry) => this.#apply(entry)));
    const flushes = this.#plugins.map((plugin) =>
      plugin.type === "destination" ? plugin.flush?.() : undefined
    );
    await Promise.all(flushes);
  }

  addOptOutListener(listener: OptOutListener) {
    this.#optOutListeners.push(listener);
  }

  onIdentityChanged(identity: IdentityChange) {
    for (const plugin of this.#plugins) {
      plugin.onIdentityChanged?.(identity);
    }
  }
  onSessionIdChanged(sessionId: number) {
    for (const plugin of this.#plugins) {
      plugin.onSessionIdChanged?.(sessionId);
    }
  }
  onOptOutChanged(optOut: boolean) {
    for (const plugin of this.#plugins) {
      plugin.onOptOutChanged?.(optOut);
    }
    quietly(this.#notifyOptOut(this.#optOutListeners, optOut), (reason) =>
      this.#logger?.error("Error calling optOut listener", String(reason))
    );
  }
  /** One after the other: the campaign must be known before the session starts. */
  async #notifyOptOut(
    [listener, ...rest]: OptOutListener[],
    optOut: boolean
  ): Promise<void> {
    await listener?.(optOut);
    if (rest.length > 0) {
      await this.#notifyOptOut(rest, optOut);
    }
  }
  onReset() {
    for (const plugin of this.#plugins) {
      plugin.onReset?.();
    }
  }

  #schedule() {
    if (this.#busy) {
      return;
    }
    this.#busy = true;
    this.#timer = setTimeout(async () => {
      const entry = this.#queue.shift();
      if (entry) {
        await this.#apply(entry);
      }
      this.#busy = false;
      if (this.#queue.length > 0) {
        this.#schedule();
      }
    }, 0);
  }

  async #enrich(type: "before" | "enrichment", event: AmplitudeEvent) {
    const plugins = this.#plugins.filter(
      (plugin): plugin is EventPlugin =>
        plugin.type !== "destination" && (plugin.type ?? "enrichment") === type
    );
    return await this.#enrichWith(plugins, type, event);
  }
  async #enrichWith(
    [plugin, ...rest]: EventPlugin[],
    type: string,
    current: AmplitudeEvent
  ): Promise<{ current: AmplitudeEvent; dropped: boolean }> {
    if (!plugin) {
      return { current, dropped: false };
    }
    const next = plugin.execute
      ? await plugin.execute({ ...current })
      : current;
    if (next === null) {
      this.#logger?.log(
        `Event filtered out by ${type} plugin '${plugin.name}'`
      );
      return { current, dropped: true };
    }
    return await this.#enrichWith(rest, type, next);
  }

  async #apply({ event, resolve }: Entry) {
    const before = await this.#enrich("before", event);
    const { current, dropped } = before.dropped
      ? before
      : await this.#enrich("enrichment", before.current);
    if (dropped) {
      resolve({ code: 0, event: current, message: "" });
      return;
    }
    const deliveries = this.#plugins.flatMap((plugin) =>
      plugin.type === "destination"
        ? [this.#deliver(plugin.execute.bind(plugin), current)]
        : []
    );
    const report = async () => {
      const [first] = await Promise.all(deliveries);
      resolve(
        first ?? {
          code: 100,
          event: current,
          message: "Event not tracked, no destination plugins on the instance",
        }
      );
    };
    // The next event does not wait for the network.
    report();
  }

  async #deliver(
    execute: (event: AmplitudeEvent) => Promise<Result>,
    event: AmplitudeEvent
  ): Promise<Result> {
    const copy = { ...event };
    try {
      return await execute(copy);
    } catch (error) {
      this.#logger?.debug(String(error));
      return { code: 0, event: copy, message: String(error) };
    }
  }
}
