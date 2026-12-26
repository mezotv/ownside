import { exposeGlobal } from "@ownside/core/client";

import type { Amplitude } from "./amplitude.js";
import { boundClient } from "./bound-client.js";
import type { Result } from "./events.js";
import { forgetStored } from "./forget.js";
import { types } from "./global.js";
import type { AmplitudeGlobal, AmplitudeQueue, Host } from "./global.js";
import { Identify } from "./identify.js";
import { Instance, projectOf } from "./instance.js";
import type { Initialization } from "./instance.js";
import type { AmplitudeOptions } from "./options.js";
import { runQueue } from "./queue.js";
import type {
  AmplitudeMethods,
  QueuedArgument,
  QueueEntry,
  Receiver,
  Recorder,
} from "./queue.js";
import { Revenue } from "./revenue.js";
import { trackVideo } from "./video.js";

// SAFETY: Each entry names a method, and the snippet recorded the arguments of that method.
const receiverOf = (methods: AmplitudeMethods) =>
  methods as AmplitudeMethods & Receiver;

const recorded = [
  "add",
  "extendSession",
  "flush",
  "groupIdentify",
  "identify",
  "init",
  "logEvent",
  "remove",
  "reset",
  "revenue",
  "setDeviceId",
  "setGroup",
  "setOptOut",
  "setSessionId",
  "setTransport",
  "setUserId",
  "track",
] as const;
/** Record calls until consent, as the snippet does. */
const createQueue = (): AmplitudeQueue => {
  const queue: QueueEntry[] = [];
  const methods = recorded.map((name) => [
    name,
    (...args: QueuedArgument[]) => {
      const { promise, resolve } = Promise.withResolvers<
        Result | Result[] | undefined
      >();
      queue.push({ args, name, resolve });
      return { promise };
    },
  ]);
  return {
    ...Object.fromEntries(methods),
    Identify,
    Revenue,
    _iq: {},
    _q: queue,
    invoked: true,
  };
};

/** The object behind `window.amplitude` and its instances. */
export class Page {
  readonly root: AmplitudeQueue & Partial<AmplitudeGlobal>;
  readonly #before: AmplitudeQueue;
  readonly #defaults: AmplitudeOptions | undefined;
  readonly #instances: Instance[] = [];
  /** Clients that the page made with `AmplitudeBrowser`. */
  #own: Amplitude[] = [];
  readonly #restore: () => void;
  #signal = AbortSignal.abort();

  constructor(host: Host, defaults?: AmplitudeOptions) {
    this.#defaults = defaults;
    this.root = host.amplitude ?? createQueue();
    this.#before = { ...this.root };
    this.#restore = exposeGlobal(host, "amplitude", this.root);
  }

  #create() {
    const instance = new Instance(this.#signal, this.#defaults);
    this.#instances.push(instance);
    return instance;
  }

  start(signal: AbortSignal) {
    this.#signal = signal;
    const AmplitudeBrowser = boundClient(signal, (client) =>
      this.#own.push(client)
    );
    if (this.#instances.length > 0) {
      for (const instance of this.#instances) {
        instance.restart(signal);
      }
      this.root.AmplitudeBrowser = AmplitudeBrowser;
      return;
    }
    const { root } = this;
    const main = this.#create();
    const createInstance = (name?: string) => {
      const { methods } = this.#create();
      if (name && root._iq) {
        root._iq[name] = methods;
      }
      return methods;
    };
    Object.assign(root, main.methods, {
      AmplitudeBrowser,
      Identify,
      Revenue,
      Types: types,
      createInstance,
      runQueuedFunctions: runQueue,
      trackVideo,
    });
    if (!root.invoked) {
      return;
    }
    runQueue(receiverOf(main.methods), root._q?.splice(0) ?? []);
    for (const [name, recorder] of Object.entries(root._iq ?? {})) {
      const instance: AmplitudeMethods & Recorder = Object.assign(
        recorder,
        createInstance(name)
      );
      runQueue(receiverOf(instance), instance._q?.splice(0) ?? []);
    }
  }

  async flush() {
    await Promise.all(
      this.#instances.map(({ client }) => client.flush().promise)
    );
  }
  /** The projects that the page's queues start after consent. */
  get #waiting() {
    const { root } = this;
    return [root, ...Object.values(root._iq ?? {})]
      .flatMap(({ _q: queue }) => queue ?? [])
      .filter(({ name }) => name === "init")
      .map(({ args }) =>
        // SAFETY: The snippet recorded the arguments of `init`.
        projectOf(args as Initialization, this.#defaults)
      );
  }
  /** Delete what every project of the page stored, also before it started. */
  forget() {
    for (const { apiKey, options } of this.#waiting) {
      forgetStored(apiKey, options);
    }
    const clients = this.#instances.map(({ client }) => client);
    for (const client of [...clients, ...this.#own.splice(0)]) {
      client.forget();
    }
  }
  /** Give the page the object back that it had. */
  dispose() {
    for (const key of Object.keys(this.root)) {
      if (!(key in this.#before)) {
        Reflect.deleteProperty(this.root, key);
      }
    }
    Object.assign(this.root, this.#before);
    this.#restore();
  }
}
