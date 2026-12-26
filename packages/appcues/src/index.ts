import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import type { Fields, Value } from "@ownside/core/values";

import { createAppcues } from "./client.js";
import type { AppcuesClient, AppcuesMethods } from "./client.js";
import type { AppcuesOptions } from "./engine.js";
import type { BundleSettings, PageSettings } from "./settings.js";

export { createAppcues } from "./client.js";
export type { AppcuesClient, AppcuesMethods } from "./client.js";
export type { AppcuesOptions } from "./engine.js";
export type { PageEvent } from "./events.js";
export type { Listener } from "./hub.js";
export type * from "./settings.js";

/** What Appcues' loader queues: a method name, then its arguments. */
export type QueuedCall = [string, ...(Value | Resolve)[]];
type Resolve = (user: Fields) => void;
export type AppcuesGlobal = Partial<AppcuesMethods> & { VERSION?: string };
interface AppcuesWindow extends Window {
  Appcues?: AppcuesGlobal | QueuedCall[];
  AppcuesBundleSettings?: BundleSettings;
  AppcuesSettings?: PageSettings;
}
export interface InstallOptions extends Omit<AppcuesOptions, "accountId"> {
  /** The default is the account in `window.AppcuesBundleSettings`. */
  accountId?: string;
}

const isMethod = (
  name: string,
  api: AppcuesMethods
): name is keyof AppcuesMethods => Object.hasOwn(api, name);

const answer = async (api: AppcuesMethods, resolve: Resolve) => {
  resolve(await api.user());
};
const replay = (calls: QueuedCall[], api: AppcuesMethods) => {
  for (const [name, ...values] of calls) {
    // The loader queues a promise for `user`: its first argument settles it.
    if (name === "user") {
      const [resolve] = values;
      if (isCallable(resolve)) {
        void answer(api, resolve);
      }
    } else if (isMethod(name, api)) {
      // SAFETY: The page queued the arguments of this very method.
      const method = api[name] as (...values: (Value | Resolve)[]) => void;
      method(...values);
    }
  }
};

const registry = installations<Window, AppcuesClient>();
/** Offer `window.Appcues` and run the calls that a page has queued. */
export const installAppcues = (
  options: InstallOptions = {},
  host: AppcuesWindow = window
): AppcuesClient =>
  installOnce(registry, host, () => {
    const queued = Array.isArray(host.Appcues) ? [...host.Appcues] : [];
    const bundle = options.bundle ?? host.AppcuesBundleSettings ?? {};
    const settings = options.settings
      ? { enableURLDetection: true, ...options.settings }
      : (host.AppcuesSettings ?? { enableURLDetection: true });
    const client = createAppcues({
      ...options,
      accountId: options.accountId ?? String(bundle.accountId ?? ""),
      bundle,
      settings,
    });
    const { consent: _consent, dispose, ...methods } = client;
    const restore = [
      exposeGlobal(host, "AppcuesSettings", settings),
      exposeGlobal(host, "Appcues", methods),
    ];
    replay(queued, client);
    return {
      ...client,
      dispose() {
        dispose();
        for (const undo of restore) {
          undo();
        }
      },
    };
  });
