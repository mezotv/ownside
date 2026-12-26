import { later } from "@ownside/core/client";

import { ContextCancelation, failureFrom } from "./cancelation.js";
import type { Failure } from "./cancelation.js";
import { EventContext } from "./context.js";
import type { Integrations } from "./context.js";
import { Emitter } from "./emitter.js";
import type { Plugin } from "./plugin.js";
import type { RetryQueue } from "./retry-queue.js";
import { pause } from "./timing.js";

interface PipelineEvents<Client> {
  delivery_failure: [EventContext, Failure];
  delivery_retry: [EventContext];
  delivery_success: [EventContext];
  /** The delivered event, whether it arrived, and the queued event behind it. */
  flush: [EventContext, boolean, EventContext?];
  initialization_failure: [Plugin<Client>];
  message_delivered: [EventContext];
  message_enriched: [EventContext, Plugin<Client>];
}

export interface PipelineOptions {
  /** The page is going away. Timers may not run again, so nothing waits. */
  isLeaving?: () => boolean;
  /** Add a plugin once it has loaded, and wait for destinations too. */
  placeWhenLoaded?: boolean;
}

const disposed = () =>
  new ContextCancelation({ reason: "Client disposed", retry: false });

/**
 * Run one plugin, unless the signal aborted. Only a middleware cancelation
 * escapes as an exception.
 */
export const attempt = async <Client>(
  context: EventContext,
  plugin: Plugin<Client>,
  signal: AbortSignal
): Promise<EventContext | Failure> => {
  if (signal.aborted) {
    return disposed();
  }
  context.log("debug", "plugin", { plugin: plugin.name });
  const { type } = context.event;
  if (!plugin[type]) {
    return context;
  }
  const start = Date.now();
  try {
    const next = (await plugin[type](context)) ?? context;
    const tags = [`plugin:${plugin.name}`];
    next.stats.gauge("plugin_time", Date.now() - start, tags);
    return next;
  } catch (error) {
    const failure = failureFrom(error);
    if (failure instanceof ContextCancelation) {
      if (failure.type === "middleware_cancellation") {
        throw failure;
      }
      context.log("warn", failure.type, { plugin: plugin.name });
      return failure;
    }
    context.log("error", "plugin Error", failure);
    context.stats.increment("plugin_error", 1, [`plugin:${plugin.name}`]);
    return failure;
  }
};

/** Deliver events through the plugins, one at a time and in order. */
export class Pipeline<Client> extends Emitter<PipelineEvents<Client>> {
  readonly criticalTasks = {
    done: async () => {
      await Promise.all(this.#critical);
    },
    run: async (task: () => Promise<void>) => {
      const running = task();
      this.#critical.add(running);
      try {
        await running;
      } finally {
        this.#critical.delete(running);
      }
    },
  };
  failedInitializations: string[] = [];
  plugins: Plugin<Client>[] = [];
  readonly queue: RetryQueue;
  readonly #critical = new Set<Promise<void>>();
  #direct = 0;
  #flushing = false;
  readonly #options: PipelineOptions;
  readonly #own: string;
  readonly #signal: AbortSignal;

  /** The vendor's own destination ignores "All: false". */
  constructor(
    queue: RetryQueue,
    own: string,
    signal: AbortSignal,
    options: PipelineOptions = {}
  ) {
    super();
    this.queue = queue;
    this.#own = own;
    this.#signal = signal;
    this.#options = options;
    queue.onReady = () => this.#scheduleFlush();
    signal.addEventListener("abort", () => this.removeListeners(), {
      once: true,
    });
    if (queue.length) {
      this.#scheduleFlush();
    }
  }

  readonly register = async (
    context: EventContext,
    plugin: Plugin<Client>,
    client: Client
  ) => {
    // An earlier plugin or a slow load can come with a refusal.
    if (this.#signal.aborted) {
      return;
    }
    if (this.#options.placeWhenLoaded) {
      await this.#place(context, plugin, client);
      return;
    }
    this.plugins.push(plugin);
    const load = async () => {
      try {
        await plugin.load(context, client);
      } catch (error) {
        this.failedInitializations.push(plugin.name);
        this.emit("initialization_failure", plugin);
        console.warn(plugin.name, error);
        const failure = failureFrom(error);
        context.log("warn", "Failed to load destination", {
          error: String(failure instanceof Error ? failure : failure.reason),
          plugin: plugin.name,
        });
        this.plugins = this.plugins.filter((item) => item !== plugin);
      }
    };
    const loading = load();
    if (plugin.type !== "destination" || plugin.name === this.#own) {
      await loading;
    }
  };

  readonly deregister = async (
    context: EventContext,
    plugin: Plugin<Client>,
    client: Client
  ) => {
    try {
      await plugin.unload?.(context, client);
      this.plugins = this.plugins.filter(({ name }) => name !== plugin.name);
    } catch {
      context.log("warn", "Failed to unload destination", {
        plugin: plugin.name,
      });
    }
  };

  readonly isEmpty = () => this.queue.length === 0;
  /** Skip the queue when nothing waits in it, or when the page is leaving. */
  readonly sendsDirectly = () =>
    this.isEmpty() || Boolean(this.#options.isLeaving?.());

  readonly dispatch = async (context: EventContext) => {
    context.log("debug", "Dispatching");
    context.stats.increment("message_dispatched");
    this.queue.push(context);
    const delivered = this.#settled(context);
    this.#scheduleFlush();
    return await delivered;
  };

  /** Skip the queue. This keeps the first event fast when nothing waits. */
  readonly dispatchSingle = async (context: EventContext) => {
    context.log("debug", "Dispatching");
    context.stats.increment("message_dispatched");
    this.queue.countAttempt(context);
    context.attempts = 1;
    try {
      return await this.#deliverDirectly(context);
    } catch (error) {
      const reason = failureFrom(error);
      if (this.#retry(reason, context)) {
        return await this.#settled(context);
      }
      context.setFailedDelivery({ reason });
      return context;
    }
  };

  /** Wait until nothing is under way, queued or scheduled for a retry. */
  readonly idle = async () => {
    while (this.queue.todo || this.#flushing || this.#direct) {
      // oxlint-disable-next-line no-await-in-loop -- Poll until the queue drains.
      if (!(await pause(this.#signal, 10))) {
        return;
      }
    }
  };

  async #place(context: EventContext, plugin: Plugin<Client>, client: Client) {
    try {
      await plugin.load(context, client);
      this.plugins.push(plugin);
    } catch (error) {
      if (plugin.type !== "destination") {
        throw error;
      }
      this.failedInitializations.push(plugin.name);
      console.warn(plugin.name, error);
      context.log("warn", "Failed to load destination", {
        plugin: plugin.name,
      });
    }
  }

  async #settled(context: EventContext) {
    const { promise, resolve } = Promise.withResolvers<EventContext>();
    const settled = new AbortController();
    const listener = (
      flushed: EventContext,
      _delivered: boolean,
      queued = flushed
    ) => {
      if (queued.isSame(context)) {
        resolve(flushed);
      }
    };
    this.on("flush", listener);
    this.#signal.addEventListener("abort", () => resolve(context), {
      once: true,
      signal: settled.signal,
    });
    if (this.#signal.aborted) {
      resolve(context);
    }
    const result = await promise;
    this.off("flush", listener);
    settled.abort();
    return result;
  }

  #retry(reason: Failure, context: EventContext) {
    return (
      (!(reason instanceof ContextCancelation) || reason.retry) &&
      this.queue.pushWithBackoff(context)
    );
  }

  #scheduleFlush() {
    if (this.#flushing) {
      return;
    }
    this.#flushing = true;
    later(this.#signal, 0, async () => {
      await this.#flush();
      later(this.#signal, 0, () => {
        this.#flushing = false;
        if (this.queue.length) {
          this.#scheduleFlush();
        }
      });
    });
  }

  async #flush() {
    const context = this.queue.pop();
    if (!context) {
      return;
    }
    context.attempts = this.queue.attempts(context);
    try {
      const delivered = await this.#deliver(context);
      this.emit("flush", delivered, !delivered.failedDelivery(), context);
    } catch (error) {
      const reason = failureFrom(error);
      if (!this.#retry(reason, context)) {
        context.setFailedDelivery({ reason });
        this.emit("flush", context, false);
      }
    }
  }

  async #deliverDirectly(context: EventContext) {
    this.#direct += 1;
    try {
      return await this.#deliver(context);
    } finally {
      this.#direct -= 1;
    }
  }

  async #deliver(context: EventContext) {
    await this.criticalTasks.done();
    const start = Date.now();
    let current = context;
    try {
      current = await this.#run(context);
    } catch (error) {
      this.#fail(context, failureFrom(error));
      throw error;
    }
    const failure = current.failedDelivery();
    if (failure) {
      this.#fail(current, failure.reason);
      return current;
    }
    this.emit("delivery_success", current);
    current.stats.gauge("delivered", Date.now() - start);
    current.log("debug", "Delivered", current.event);
    return current;
  }

  #fail(context: EventContext, reason: Failure) {
    context.log(
      "error",
      "Failed to deliver",
      reason instanceof Error ? reason : { reason: reason.reason }
    );
    this.emit("delivery_failure", context, reason);
    context.stats.increment("delivery_failed");
  }

  #available(type: Plugin["type"], integrations: Integrations) {
    return this.plugins.filter((plugin) => {
      if (plugin.type !== type) {
        return false;
      }
      const { alternativeNames = [], name } = plugin;
      if (type !== "destination" && name !== this.#own) {
        return true;
      }
      const alternative = alternativeNames
        .map((other) => integrations[other])
        .findLast((value) => value !== undefined);
      const fallback = name === this.#own ? true : integrations.All;
      return (integrations[name] ?? alternative ?? fallback) !== false;
    });
  }

  async #run(original: EventContext) {
    let context = original;
    if (context.attempts > 1) {
      this.emit("delivery_retry", context);
    }
    const { integrations: initial } = context.event;
    const enrichment = this.#available("enrichment", initial);
    for (const plugin of this.#available("before", initial)) {
      // oxlint-disable-next-line no-await-in-loop -- Each plugin sees the previous result.
      const next = await attempt(context, plugin, this.#signal);
      if (!(next instanceof EventContext)) {
        context.log("debug", "Context canceled");
        context.stats.increment("context_canceled");
        throw next;
      }
      context = next;
      this.emit("message_enriched", context, plugin);
    }
    for (const plugin of enrichment) {
      // oxlint-disable-next-line no-await-in-loop -- Each plugin sees the previous result.
      const next = await attempt(context, plugin, this.#signal);
      if (next instanceof EventContext) {
        context = next;
      }
      this.emit("message_enriched", context, plugin);
    }
    const { integrations } = context.event;
    const destinations = this.#available("destination", integrations);
    const after = this.#available("after", integrations);
    const active = this.#options.isLeaving?.()
      ? !this.#signal.aborted
      : await pause(this.#signal, 0);
    if (!active) {
      throw disposed();
    }
    const current = context;
    await Promise.all(
      destinations.map((plugin) => attempt(current, plugin, this.#signal))
    );
    context.stats.increment("message_delivered");
    this.emit("message_delivered", context);
    await Promise.all(
      after.map((plugin) => attempt(current, plugin, this.#signal))
    );
    return context;
  }
}
