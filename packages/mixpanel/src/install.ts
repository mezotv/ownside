import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { eraseInstance } from "./erase.js";
import { helpers } from "./helpers.js";
import { Mixpanel } from "./mixpanel.js";
import type { MixpanelOptions } from "./mixpanel.js";
import { drainQueue, queueMethods } from "./queue.js";
import type { Initialization, MixpanelQueue } from "./queue.js";

type Root = Mixpanel | MixpanelQueue;
interface Host extends Window {
  mixpanel?: Root | undefined;
}
type NamedInstances = Record<string, Root | undefined>;
export interface MixpanelInstallOptions {
  /** False leaves the queue of the page and stored data alone until `consent` is called. */
  consent?: boolean;
  /** Options for every instance that the page creates. The page's own options win. */
  defaults?: MixpanelOptions;
}
export interface MixpanelInstallation {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  /** The value of `window.mixpanel`: the queue first, then the main instance. */
  readonly mixpanel: Root;
}

const mainName = "mixpanel";
// SAFETY: Mixpanel's snippet stores named queues as members, and the library stores named instances there.
const membersOf = (root: Root) => root as Root & NamedInstances;

const createQueue = () => {
  const queue = queueMethods([]);
  const pending: Initialization[] = [];
  queue._i = pending;
  queue.__SV = 1.2;
  queue.init = (token, options, name = mainName) => {
    pending.push([token, options, name]);
    if (name !== mainName) {
      membersOf(queue)[name] = queueMethods([]);
    }
  };
  return queue;
};

/** The instances of one page and the global that leads to them. */
class Page {
  root: Root;
  readonly #defaults: MixpanelOptions | undefined;
  readonly #initializations: Initialization[] = [];
  readonly #instances = new Map<string, Mixpanel>();
  readonly #restore: (() => void)[] = [];
  readonly #stub: MixpanelQueue;
  #signal: AbortSignal | undefined;

  constructor(stub: MixpanelQueue, defaults?: MixpanelOptions) {
    this.#stub = stub;
    this.#defaults = defaults;
    this.root = stub;
    this.#expose(stub);
  }

  #expose(value: Root) {
    this.root = value;
    const host: Host = window;
    this.#restore.push(exposeGlobal(host, "mixpanel", value));
  }

  /** Run the queue of the page. */
  start(signal: AbortSignal) {
    this.#signal = signal;
    this.#initializations.push(...(this.#stub._i?.splice(0) ?? []));
    for (const initialization of this.#initializations) {
      this.#build(initialization, signal);
    }
    this.#attach();
    for (const client of this.#instances.values()) {
      client.finishSetup();
    }
  }

  #create(initialization: Initialization): Mixpanel | undefined {
    const [token, , name = mainName] = initialization;
    const current = this.#instances.get(name);
    if (current || !token) {
      return current;
    }
    const isKnown = this.#initializations.some(
      (known) => (known[2] ?? mainName) === name
    );
    if (!isKnown) {
      this.#initializations.push(initialization);
    }
    if (!this.#signal) {
      // A new grant creates the instance.
      return;
    }
    const client = this.#build(initialization, this.#signal);
    this.#attach();
    client.finishSetup();
    return client;
  }

  #build(
    [token, options, name = mainName]: Initialization,
    signal: AbortSignal
  ): Mixpanel {
    const client = new Mixpanel(
      {
        create: (...initialization) => this.#create(initialization),
        signal,
        source: "snippet",
      },
      token,
      { ...this.#defaults, ...options },
      name
    );
    this.#instances.set(name, client);
    const queue = name === mainName ? this.#stub : membersOf(this.#stub)[name];
    if (Array.isArray(queue)) {
      drainQueue(client, client.people, queue.people?.splice(0) ?? []);
      drainQueue(client, client, queue.splice(0));
    }
    return client;
  }

  /** Expose the main instance, with the members that only the global has. */
  #attach() {
    const main = this.#instances.get(mainName);
    if (main && this.root !== main) {
      this.#expose(main);
    }
    Object.assign(this.root, {
      _: helpers,
      init: (...initialization: Initialization) => this.#create(initialization),
    });
    for (const [name, client] of this.#instances) {
      if (name !== mainName) {
        membersOf(this.root)[name] = client;
      }
    }
  }

  async flush() {
    const clients = [...this.#instances.values()];
    await Promise.all(clients.map((client) => client.flush()));
  }
  /** Delete what the instances stored, also on earlier pages. A new grant creates them again. */
  forget() {
    const known = [...this.#initializations, ...(this.#stub._i ?? [])];
    for (const [token, options, name = mainName] of known) {
      if (token && !this.#instances.has(name)) {
        eraseInstance(token, { ...this.#defaults, ...options }, name);
      }
    }
    for (const client of this.#instances.values()) {
      client.forget();
    }
    this.#instances.clear();
    this.#signal = undefined;
  }
  dispose() {
    this.#instances.clear();
    this.#signal = undefined;
    for (const restore of this.#restore.toReversed()) {
      restore();
    }
  }
}

const installations = createRegistry<Host, MixpanelInstallation>();

/** Take over the queue of Mixpanel's snippet and expose `window.mixpanel`. */
export const installMixpanel = (options: MixpanelInstallOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): MixpanelInstallation => {
    const stub = host.mixpanel ?? createQueue();
    if (!Array.isArray(stub)) {
      throw new TypeError("Mixpanel is already installed");
    }
    if ((stub.__SV ?? 0) < 1.1) {
      throw new TypeError(
        "Expected the queue of Mixpanel's snippet, version 1.1 or later"
      );
    }
    const page = new Page(stub, options.defaults);
    const gate = consentGate((signal) => page.start(signal));
    if (options.consent !== false) {
      gate.consent(true);
    }
    return {
      consent(granted) {
        if (!granted) {
          page.forget();
        }
        gate.consent(granted);
      },
      dispose() {
        gate.dispose();
        page.dispose();
      },
      flush: () => page.flush(),
      get mixpanel() {
        return page.root;
      },
    };
  });
};
