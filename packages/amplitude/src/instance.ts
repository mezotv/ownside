import { Amplitude } from "./amplitude.js";
import type { AmplitudeOptions } from "./options.js";
import { createMethods } from "./queue.js";
import type { AmplitudeMethods } from "./queue.js";

export type Initialization = Parameters<Amplitude["init"]>;
/** The key and the complete options of an `init` call of the page. */
export const projectOf = (
  [apiKey = "", user, options]: Initialization,
  defaults: AmplitudeOptions = {}
) => ({
  apiKey,
  options: { ...defaults, ...(user instanceof Object ? user : options) },
});

/** One instance of the page. It gets a new client with every grant. */
export class Instance {
  client: Amplitude;
  readonly methods: AmplitudeMethods;
  readonly #defaults: AmplitudeOptions;
  #initialization: Initialization | undefined;

  constructor(signal: AbortSignal, defaults: AmplitudeOptions = {}) {
    this.#defaults = defaults;
    this.client = new Amplitude(signal);
    this.methods = {
      ...createMethods(() => this.client),
      init: (...initialization) => this.init(initialization),
    };
  }
  init(initialization: Initialization) {
    this.#initialization = initialization;
    const [apiKey, user, options] = initialization;
    return user instanceof Object
      ? this.client.init(apiKey, { ...this.#defaults, ...user })
      : this.client.init(apiKey, user, { ...this.#defaults, ...options });
  }
  restart(signal: AbortSignal) {
    this.client = new Amplitude(signal);
    if (this.#initialization) {
      this.init(this.#initialization);
    }
  }
}
