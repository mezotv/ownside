import { installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { createClient } from "./client.js";
import type {
  Mount,
  OptimizelyClient,
  OptimizelyOptions,
  PublicApi,
} from "./client.js";
import type { Command } from "./commands.js";

export type { Choice, StringOptions } from "./analytics-strings.js";
export type {
  EventEmitterApi,
  GetModule,
  Modules,
  OptimizelyClient,
  OptimizelyOptions,
  PublicApi,
  UtilsApi,
} from "./client.js";
export type {
  Command,
  CustomEventCommand,
  EventCommand,
  ListCommand,
  ObjectCommand,
} from "./commands.js";
export type { DataApi } from "./data.js";
export type {
  EventData,
  EventFilter,
  Handler,
  Listener,
  OptimizelyEvent,
} from "./emitter.js";
export type * from "./project.js";
export type { CodeHook, CodePart, PublishedCode } from "./published.js";
export type { Geography } from "./runtime.js";
export type {
  CampaignState,
  DecisionState,
  ExperimentState,
  PageReport,
  StateFilter,
} from "./state.js";

interface OptimizelyWindow extends Window {
  optimizely?: Command[] | PublicApi | undefined;
}

/** Run a published project without `window.optimizely`. */
export const createOptimizely = (
  options: OptimizelyOptions
): OptimizelyClient => {
  const queue: Command[] = [];
  return createClient(options, {
    hide: () => {
      // The queue is empty, or waits for the next grant.
    },
    queue: () => queue,
    show: () => {
      // The caller already has the client.
    },
  });
};

const mountOn = (host: OptimizelyWindow): Mount => {
  let queue: Command[] = [];
  let shown: PublicApi | undefined;
  return {
    hide() {
      if (shown && host.optimizely === shown) {
        queue.length = 0;
        host.optimizely = queue;
      }
      shown = undefined;
    },
    queue() {
      if (Array.isArray(host.optimizely)) {
        queue = host.optimizely;
      } else if (!host.optimizely) {
        host.optimizely = queue;
      }
      return queue;
    },
    show(api) {
      shown = api;
      host.optimizely = api;
    },
  };
};

const registry = installations<Window, OptimizelyClient>();
/** Run the commands in `window.optimizely` and take its place. */
export const installOptimizely = (
  options: OptimizelyOptions,
  host: OptimizelyWindow = window
) => installOnce(registry, host, () => createClient(options, mountOn(host)));
