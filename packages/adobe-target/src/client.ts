import { consentGate } from "@ownside/core/client";

import { createUniqueness } from "./config.js";
import { toError } from "./data.js";
import { forgetVisitor } from "./forget.js";
import { createImages } from "./images.js";
import { createInstance } from "./instance.js";
import type { Instance, Shared } from "./instance.js";
import { findApexDomain } from "./jar.js";
import { isOptions } from "./options.js";
import type { Option, Options } from "./options.js";
import type { PageHooks } from "./runtime.js";
import { memoryStore } from "./storage.js";

export interface ClientOptions extends PageHooks {
  /** Whether the visitor allows Adobe. Defaults to true. */
  consent?: boolean;
}

const createShared = (hooks: PageHooks, signal: AbortSignal): Shared => ({
  apexDomain: findApexDomain(),
  clickMemory: memoryStore(),
  fireImage: createImages(signal),
  hooks,
  signal,
  uniqueness: createUniqueness(),
});

/** Run named instances while consent lasts, and set them up again after it returns. */
export const createClient = (
  { consent = true, identityPartners, onOfferScript }: ClientOptions,
  names: readonly string[],
  onStart: (name: string, signal: AbortSignal) => void
) => {
  const configs = new Map<string, Options>();
  const instances = new Map<string, Instance>();
  let shared: Shared | undefined;
  const instanceOf = (name: string, page: Shared) => {
    const current = instances.get(name) ?? createInstance(name, page);
    // A monitor can end consent while the instance is created.
    if (!page.signal.aborted) {
      instances.set(name, current);
    }
    return current;
  };
  const execute = async (
    name: string,
    command: string,
    options?: Option
  ): Promise<Options> => {
    if (!shared) {
      return {};
    }
    const running = instanceOf(name, shared).execute(command, options);
    if (command === "configure" && isOptions(options) && !configs.has(name)) {
      configs.set(name, options);
      try {
        await running;
      } catch (error) {
        configs.delete(name);
        throw error;
      }
    }
    return await running;
  };
  const restore = async (name: string, options: Options) => {
    try {
      await execute(name, "configure", options);
    } catch (error) {
      console.error(toError(error instanceof Error ? error : String(error)));
    }
  };
  const gate = consentGate((signal) => {
    const page = createShared({ identityPartners, onOfferScript }, signal);
    shared = page;
    signal.addEventListener("abort", () => {
      shared = undefined;
      instances.clear();
    });
    for (const name of names) {
      instanceOf(name, page);
      const options = configs.get(name);
      if (options && !signal.aborted) {
        void restore(name, options);
      }
      // The names that are left start with the next grant.
      if (signal.aborted) {
        return;
      }
      onStart(name, signal);
    }
  });
  const consentTo = (granted: boolean) => {
    gate.consent(granted);
    if (!granted) {
      forgetVisitor();
    }
  };
  return {
    /** Stop everything on refusal. A later grant starts with the same settings. */
    consent: consentTo,
    dispose: gate.dispose,
    execute,
    async flush() {
      await Promise.all([...instances.values()].map(({ flush }) => flush()));
    },
    /** Set an instance up, now or when consent arrives. */
    setup(name: string, options: Options | undefined) {
      if (!options) {
        return;
      }
      if (shared) {
        void restore(name, options);
      } else {
        configs.set(name, options);
      }
    },
    /** Run the first start, unless the visitor has not agreed yet. */
    start() {
      // A missing answer is no refusal, so nothing is deleted here.
      if (consent) {
        gate.consent(true);
      }
    },
  };
};
export type Client = ReturnType<typeof createClient>;
