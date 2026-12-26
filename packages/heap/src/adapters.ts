import { later } from "@ownside/core/client";
import { readHints } from "@ownside/core/hints";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { AdapterDependencies } from "./adapter-dependencies.js";
import type { Engine } from "./engine.js";
import type { Integration } from "./settings.js";

const longestBlock = 5000;
export type AdapterFunction = (dependencies: AdapterDependencies) => void;
export interface AdapterOptions {
  /** Milliseconds that the adapter may hold messages back. At most five seconds. */
  blockDurationInMs?: number;
  /** Hold messages until `markAdapterAsResolved` runs for this adapter. */
  isBlocking?: boolean;
  rerunOnNewPageview?: boolean;
}
export interface Adapter {
  fn: AdapterFunction;
  name: string;
}
interface Registered extends Adapter {
  delay: number;
  isBlocking: boolean;
  isRepeated: boolean;
}
const contentsquareNames = ["contentsquare", "hoh-contentsquare"];
const replayNames = new Set(["auryc", "session_replay", ...contentsquareNames]);
const hintsAdapter = "uach_adapter";

/** Extensions that run when Heap starts and can hold its messages back. */
export class Adapters {
  readonly #adapters: Registered[] = [];
  readonly #engine: Engine;
  readonly #waiting = new Set<string>();
  #startedAt = Number.MAX_SAFE_INTEGER;
  dependencies: AdapterDependencies | undefined;
  hasStarted = false;
  constructor(engine: Engine) {
    this.#engine = engine;
  }
  get isBlocking() {
    return (
      this.#startedAt + longestBlock >= Date.now() &&
      (!this.hasStarted || this.#waiting.size > 0)
    );
  }
  add({ fn, name }: Adapter, options: AdapterOptions = {}) {
    if (this.hasStarted || this.#adapters.some((item) => item.name === name)) {
      return false;
    }
    const { blockDurationInMs: duration } = options;
    this.#adapters.push({
      delay: duration && duration < longestBlock ? duration : longestBlock,
      fn,
      isBlocking: options.isBlocking ?? false,
      isRepeated: options.rerunOnNewPageview ?? false,
      name,
    });
    return true;
  }
  resolve(name: string) {
    this.#waiting.delete(name);
    if (!this.isBlocking) {
      this.#engine.pipeline.releaseMetadata();
    }
  }
  start(dependencies: AdapterDependencies) {
    this.dependencies = dependencies;
    const { settings } = this.#engine;
    for (const { config, fn, name } of settings.integrations ?? []) {
      if (this.#isAllowed(name)) {
        this.add({ fn, name }, config);
      }
    }
    this.add(
      {
        fn: () => {
          void this.#readHints();
        },
        name: hintsAdapter,
      },
      { blockDurationInMs: 1000, isBlocking: true }
    );
    this.#run(this.#adapters);
  }
  /** Repeat the adapters that asked for it when a session starts a page view. */
  rerun() {
    this.#run(this.#adapters.filter(({ isRepeated }) => isRepeated));
  }
  /** A page view from `trackPageview` or navigation runs the integrations again. */
  runForPageview() {
    const { dependencies } = this;
    const { disableSessionReplay, integrations } = this.#engine.settings;
    if (!dependencies || !integrations?.length) {
      return;
    }
    const allowed = integrations.filter(
      ({ name }) => !(disableSessionReplay && replayNames.has(name))
    );
    for (const integration of allowed) {
      this.#call(integration, dependencies);
    }
    this.rerun();
  }

  #isAllowed(name: string) {
    const { csSettings, disableSessionReplay } = this.#engine.settings;
    return (
      !(disableSessionReplay && replayNames.has(name)) &&
      (csSettings?.heapTagStatus === "heap_sideloads_cs" ||
        !contentsquareNames.includes(name))
    );
  }
  #call(
    { fn, name }: Pick<Integration, "fn" | "name">,
    dependencies: AdapterDependencies
  ) {
    try {
      fn(dependencies);
      return true;
    } catch (error) {
      this.#engine.logger.warn(`Heap: adapter ${name} failed`, {
        reason: String(error),
      });
      return false;
    }
  }
  #run(adapters: readonly Registered[]) {
    const { dependencies } = this;
    if (!dependencies) {
      return;
    }
    this.hasStarted = true;
    this.#startedAt = Date.now();
    for (const adapter of adapters) {
      const { delay, isBlocking, name } = adapter;
      if (isBlocking) {
        this.#waiting.add(name);
      }
      if (!this.#call(adapter, dependencies)) {
        this.resolve(name);
      }
      later(this.#engine.signal, delay, () => this.resolve(name));
    }
  }
  async #readHints() {
    const hints = await readHints([
      "fullVersionList",
      "platformVersion",
      "model",
    ]);
    if (hints) {
      const brand = navigator.userAgent.includes("Chromium")
        ? "Chromium"
        : "Chrome";
      const found = hints.fullVersionList?.filter((item) =>
        item.brand.includes(brand)
      );
      const values: Fields = compact({
        browser_version: found?.at(-1)?.version ?? "",
        model: hints.model,
        platform_version: hints.platformVersion,
      });
      this.#engine.hints = values;
    }
    this.resolve(hintsAdapter);
  }
}
