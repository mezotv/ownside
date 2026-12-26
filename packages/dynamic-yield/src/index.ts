import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import { createClient } from "./client.js";
import type {
  DynamicYieldClient,
  DynamicYieldOptions,
  Mount,
  PublicApi,
  ServerUtil,
  Tools,
} from "./client.js";
import type { QueuedCommand, Send } from "./commands.js";
import type { SiteData } from "./site.js";

export type {
  DynamicYieldClient,
  DynamicYieldOptions,
  ServerUtil,
  Tools,
} from "./client.js";
export type * from "./commands.js";
export type { Hooks } from "./runtime.js";
export type * from "./site.js";
export type { ActivityQuery, ProductQuery } from "./visitor-data.js";

/** The names that Dynamic Yield's script gives to its options and actions. */
const constants = {
  ACTION_TYPES: {
    JAVASCRIPT: 5,
    MULTI_TOUCH: 22,
    NOTIFICATION: 4,
    OVERLAY: 3,
  },
  OPTION_EXP_DEFAULT: "expDefault",
  OPTION_FORCE_CALCULATION: "isForceCalculation",
  OPTION_VARIATION_SET_ID: "variationSetId",
  ready: true,
} as const;
export type LegacyTools = Tools & typeof constants;
/** `DY.API(name, value)`. Pages may queue calls in `actions` beforehand. */
export type CommandFunction = Send & { actions?: QueuedCommand[] };
export interface PageState extends Partial<PublicApi["shared"]> {
  API?: CommandFunction;
  ServerUtil?: ServerUtil;
}
const $dy = () => {
  // The original does nothing either. Only its members have a use.
};
interface DynamicYieldWindow extends Window {
  $dy?: PublicApi["sliders"];
  DY?: PageState;
  DYExps?: SiteData;
  DYJSON?: JSON;
  DYO?: Partial<LegacyTools>;
}

/** Run the campaigns of a section without page globals. */
export const createDynamicYield = (
  options: DynamicYieldOptions
): DynamicYieldClient => {
  const state: Fields = {};
  return createClient(options, {
    commands: () => [],
    hide: () => {
      // Nothing was shown.
    },
    show: () => {
      // The caller already has the client.
    },
    state: () => state,
  });
};

const mountOn = (host: DynamicYieldWindow): Mount => {
  let restore: (() => void)[] = [];
  const page = () => {
    host.DY ??= {};
    return host.DY;
  };
  return {
    commands: () => page().API?.actions?.splice(0) ?? [],
    hide() {
      for (const undo of restore) {
        undo();
      }
      restore = [];
    },
    show({ run, serverUtil, shared, sliders, tools }: PublicApi) {
      const command: CommandFunction = (name, ...[value]) => run([name, value]);
      restore = [
        exposeGlobal(page(), "API", command),
        exposeGlobal(page(), "ServerUtil", serverUtil),
        exposeGlobal(page(), "CoreUtils", shared.CoreUtils),
        exposeGlobal(page(), "StorageUtils", shared.StorageUtils),
        exposeGlobal(page(), "renderSmartCarousel", shared.renderSmartCarousel),
        exposeGlobal(
          page(),
          "renderSmartTagSlider",
          shared.renderSmartTagSlider
        ),
        exposeGlobal(host, "$dy", Object.assign($dy, sliders)),
        exposeGlobal(host, "DYJSON", JSON),
        exposeGlobal(host, "DYO", { ...host.DYO, ...constants, ...tools }),
      ];
    },
    // SAFETY: Everything in `window.DY` besides the two functions is data.
    state: () => page() as Fields,
  };
};

const registry = installations<Window, DynamicYieldClient>();
/** Run `window.DYExps` and offer `window.DY.API` and `window.DYO`. */
export const installDynamicYield = (
  options: DynamicYieldOptions = {},
  host: DynamicYieldWindow = window
) =>
  installOnce(registry, host, () =>
    createClient({ data: host.DYExps ?? {}, ...options }, mountOn(host))
  );
