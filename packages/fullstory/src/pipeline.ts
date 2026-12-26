import { numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { Activity } from "./activity.js";
import type { Observation } from "./api-types.js";
import { BundleBuilder } from "./bundle-builder.js";
import type { Cookies } from "./cookies.js";
import { Dwell } from "./dwell.js";
import type { RecordedEvent } from "./events.js";
import { Hibernation } from "./hibernation.js";
import { immediateMode } from "./immediate.js";
import { kinds, reasons } from "./kinds.js";
import type { EventQueue } from "./queue.js";
import type { SavedBundles } from "./saved-bundles.js";
import type { PageIds, Server } from "./server.js";
import { Uploader } from "./uploader.js";

const second = 1000;
const defaultInterval = 5 * second;
const minimumInterval = 100;
const defaultHeartbeat = 256_200;
const defaultTimeout = 1800 * second;

export interface PipelineOptions {
  cookies: Cookies;
  ids: PageIds;
  /** The event that ends each bundle. */
  marker: Value[];
  onBundle: (observation: Observation) => void;
  onRefusal: () => void;
  queue: EventQueue;
  referrer: string;
  /** The reply that started the page view. */
  reply: Fields;
  flags: Fields;
  saved: SavedBundles;
  server: Server;
  signal: AbortSignal;
  split: (reason: number) => void;
}

/** Take events from the queue to the service, for as long as the visitor is there. */
export class Pipeline {
  readonly #activity = new Activity();
  readonly #builder: BundleBuilder;
  readonly #controller = new AbortController();
  readonly #interval: number;
  readonly #options: PipelineOptions;
  #hibernation: Hibernation | undefined;
  #immediate: ((event: RecordedEvent) => void) | undefined;
  #uploader: Uploader | undefined;

  constructor(options: PipelineOptions) {
    const { flags, marker, reply, signal } = options;
    this.#options = options;
    this.#interval = Math.max(
      minimumInterval,
      numberOf(reply.BundleUploadIntervalMS) || defaultInterval
    );
    this.#builder = new BundleBuilder(
      {
        forced: Boolean(flags.DisableInertBundles),
        shorten: Boolean(flags.UseLZEncoding) || !options.server.compressed,
        thrifty: Boolean(flags.UseMinNetworkBudget),
      },
      marker
    );
    signal.addEventListener("abort", () => this.#controller.abort(), {
      once: true,
    });
  }

  get lastActivity() {
    return this.#activity.last;
  }

  start(onRunning: () => void) {
    const { flags, queue } = this.#options;
    if (flags.ImmediateMode) {
      this.#immediate = immediateMode(
        this.#controller.signal,
        this.#interval,
        this.flush
      );
    }
    queue.start(() => {
      this.#run();
      onRunning();
    });
  }

  readonly add = (events: RecordedEvent[]) => {
    for (const event of events) {
      this.#builder.add(event);
    }
  };

  readonly onEvent = (event: RecordedEvent) => {
    this.#hibernation?.onEvent(event);
    this.#immediate?.(event);
  };

  readonly flush = () => {
    this.#options.queue.flush();
    void this.#uploader?.flush();
  };

  /** Resolve when everything was sent that was recorded until now. */
  async settled() {
    this.#options.queue.flush();
    await this.#uploader?.flush();
  }

  /** The page may be gone soon. */
  readonly save = () => {
    this.flush();
    this.#uploader?.close();
  };

  /** Timers do not run while a page is frozen. */
  check() {
    this.#hibernation?.check();
  }

  stop() {
    this.#controller.abort();
    this.#options.saved.stop();
    this.#uploader = undefined;
  }

  #run() {
    const {
      cookies,
      flags,
      ids,
      onBundle,
      onRefusal,
      queue,
      referrer,
      reply,
      saved,
      server,
      signal,
      split,
    } = this.#options;
    this.#hibernation = new Hibernation({
      activity: this.#activity,
      heartbeat: Math.max(
        second,
        numberOf(reply.HeartbeatIntervalMS) || defaultHeartbeat
      ),
      onHeartbeat: (idle) => queue.record(kinds.heartbeat, [idle]),
      onIdle: (late) => {
        if (late) {
          this.#uploader?.close();
        } else {
          queue.record(kinds.unload, [reasons.idle]);
          this.save();
        }
        this.stop();
      },
      onReturn: () => split(reasons.idle),
      signal,
      timeout: numberOf(reply.PageInactivityTimeoutMS) || defaultTimeout,
    });
    const seconds = flags.UseDwellTime ? (numberOf(reply.DwellTime) ?? 0) : 0;
    if (seconds > 0) {
      void server.visit(ids, referrer);
    }
    this.#uploader = new Uploader({
      builder: this.#builder,
      dwell: new Dwell(ids, cookies, seconds),
      idle: () => this.#activity.idle,
      ids,
      interval: this.#interval,
      onBundle,
      onRefusal,
      onTooLarge: () => split(reasons.size),
      saved,
      server,
      signal: this.#controller.signal,
      startedAt: queue.startedAt,
    });
  }
}
