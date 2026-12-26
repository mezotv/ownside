import { wrapMethod } from "@ownside/replay/patch";

import { describeConsole } from "./console-text.js";
import type { Feature, Host } from "./host.js";
import { LogQueue, logContext } from "./log-queue.js";
import type { LogRecord, LogsOptions } from "./options.js";
import { recordOf } from "./values.js";
import type { Properties, Value } from "./values.js";

const consoleKey = "$logs_capture_enabled_server_side";
const longestWait = 30_000;
const none: LogsOptions = {};
const methods = {
  debug: "debug",
  error: "error",
  info: "info",
  log: "info",
  warn: "warn",
} as const;
type Method = keyof typeof methods;

interface Written {
  method: Method;
  values: Value[];
  context: Properties;
  time: number;
}

/** Send log records and, when enabled, console output. */
export class Logs implements Feature {
  readonly #host: Host;
  readonly #flags: () => string[];
  #direct: { options: LogsOptions; queue: LogQueue } | undefined;
  #console: { options: LogsOptions; queue: LogQueue } | undefined;
  /** Output from before the project's settings arrived. */
  #early: Written[] | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stops: (() => void)[] = [];
  #writing = false;
  #enabled = false;

  constructor(host: Host, flags: () => string[]) {
    this.#host = host;
    this.#flags = flags;
  }

  start() {
    window.addEventListener(
      "online",
      () => {
        this.#direct?.queue.reconnect();
        this.#console?.queue.reconnect();
      },
      { signal: this.#host.signal }
    );
    const { config, persistence } = this.#host;
    if (config.logs?.captureConsoleLogs) {
      this.#enable();
    } else if (
      persistence.get(consoleKey) &&
      !config.advanced_disable_flags &&
      this.#host.capturing
    ) {
      // The project captured console output on the last page, so it may again.
      this.#early = [];
      this.#watch();
      this.#timer = setTimeout(() => this.#forgetEarly(), longestWait);
    }
  }
  onSettings(settings: Properties | undefined) {
    const { captureConsoleLogs: wanted } = recordOf(settings?.logs);
    if (wanted !== undefined) {
      this.#host.persistence.register({ [consoleKey]: Boolean(wanted) });
    }
    if (wanted) {
      this.#enable();
    } else {
      this.#forgetEarly();
    }
  }
  onOptions() {
    if (this.#host.config.logs?.captureConsoleLogs) {
      this.#enable();
    }
  }

  #enable() {
    if (this.#enabled) {
      return;
    }
    this.#enabled = true;
    clearTimeout(this.#timer);
    const early = this.#early ?? [];
    this.#early = undefined;
    this.#watch();
    for (const written of early) {
      this.#record(written);
    }
  }
  #forgetEarly() {
    clearTimeout(this.#timer);
    this.#early = undefined;
    if (!this.#enabled) {
      this.#unwatch();
    }
  }
  #watch() {
    if (this.#stops.length > 0) {
      return;
    }
    // SAFETY: The keys are exactly the names listed above.
    for (const method of Object.keys(methods) as Method[]) {
      this.#stops.push(
        wrapMethod(console, method, (original) => {
          const replacement = (...values: Value[]) => {
            this.#onOutput(method, values);
            original.apply(console, values);
          };
          return replacement;
        })
      );
    }
  }
  #unwatch() {
    for (const stop of this.#stops.splice(0)) {
      stop();
    }
  }
  #onOutput(method: Method, values: Value[]) {
    // Skip this package's own messages, and output that writing a record causes.
    if (
      this.#writing ||
      values.length === 0 ||
      values[0] === "[PostHog]" ||
      !this.#host.capturing
    ) {
      return;
    }
    this.#writing = true;
    try {
      const written = {
        context: this.#context(),
        method,
        time: Date.now(),
        values,
      };
      if (this.#enabled) {
        this.#record(written);
      } else if (
        this.#early &&
        this.#early.length < (this.#host.config.logs?.maxBufferSize ?? 100)
      ) {
        this.#early.push(written);
      }
    } finally {
      this.#writing = false;
    }
  }
  #record({ context, method, time, values }: Written) {
    const { attributes, body } = describeConsole(values);
    const source = { "log.source": `console.${method}` };
    this.#consoleQueue.add(
      {
        attributes: {
          ...source,
          host: location.host,
          ...attributes,
        },
        body,
        level: methods[method],
      },
      () => context,
      time
    );
  }
  #context() {
    return logContext(this.#host, this.#flags());
  }

  get #options() {
    return this.#host.config.logs ?? none;
  }
  get #queue() {
    const options = this.#options;
    if (this.#direct?.options !== options) {
      this.#direct?.queue.clear();
      this.#direct = { options, queue: new LogQueue(this.#host, { options }) };
    }
    return this.#direct.queue;
  }
  get #consoleQueue() {
    const options = this.#options;
    if (this.#console?.options !== options) {
      this.#console?.queue.clear();
      this.#console = {
        options,
        queue: new LogQueue(this.#host, { console: true, options }),
      };
    }
    return this.#console.queue;
  }

  capture(record: LogRecord) {
    this.#queue.add(record, () => this.#context());
  }
  flush() {
    this.#direct?.queue.flush();
    this.#console?.queue.flush();
  }

  /** Runs after the page leave event, as in PostHog's own script. */
  onLeft() {
    if (this.#host.config.request_batching) {
      this.unload();
    }
  }
  /** Send what waits at once, because no later moment will come. */
  unload() {
    this.#direct?.queue.unload();
    this.#console?.queue.unload();
  }
  onReset() {
    this.discard();
  }
  discard() {
    this.#forgetEarly();
    this.#direct?.queue.clear();
    this.#console?.queue.clear();
  }
  dispose() {
    this.discard();
    this.#unwatch();
    this.#enabled = false;
  }
}
