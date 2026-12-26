import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { SharedOptions } from "./client.js";
import { createRunner } from "./client.js";
import { createConfig } from "./config.js";
import type { PendoGlobal } from "./public-api.js";
import { createPublicApi, drainQueue } from "./public-api.js";
import type { PendoOptions } from "./settings.js";

export interface PendoInstallOptions extends SharedOptions {
  /**
   * False means that the visitor did not answer yet. Pendo then sends, stores and
   * deletes nothing until `consent(true)` or `consent(false)`.
   */
  consent?: boolean;
}
export interface PendoInstallation {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
interface Host extends Window {
  pendo?: PendoGlobal;
  /** Options that a page sets before the script of Pendo runs. */
  pendo_options?: PendoOptions;
}
const isRecord = (value: PendoOptions | undefined): value is PendoOptions =>
  Object.prototype.toString.call(value) === "[object Object]";
const installations = createRegistry<Host, PendoInstallation>();

/** Take over the queue of the Pendo snippet and expose `window.pendo`. */
export const installPendo = ({
  consent = true,
  ...options
}: PendoInstallOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): PendoInstallation => {
    const stub = host.pendo ?? {};
    if (stub.VERSION) {
      throw new TypeError("Pendo is already installed");
    }
    const runner = createRunner({
      ...options,
      global: () => stub,
      page: () => stub,
    });
    const restore = exposeGlobal(host, "pendo", stub);
    const removeApi = createPublicApi(stub, runner);
    const dispose = () => {
      runner.dispose();
      removeApi();
      restore();
    };
    const pageOptions = isRecord(host.pendo_options) ? host.pendo_options : {};
    const settings = createConfig(options.config ?? {}, () => stub);
    settings.setPage(pageOptions);
    const queued = [...(stub._q ?? [])];
    try {
      // Otherwise the page starts Pendo with a call of `initialize`.
      if (!settings.flag("disableAutoInitialize")) {
        // As in the original, these options win over those of a later `initialize`.
        if (host.pendo_options === pageOptions) {
          runner.initialize(pageOptions);
        }
        drainQueue(stub);
      }
      if (consent) {
        runner.consent(true);
      } else {
        runner.hold();
      }
    } catch (error) {
      dispose();
      // The next installation needs the calls that this one took.
      stub._q?.splice(0, Infinity, ...queued);
      throw error;
    }
    return {
      consent: runner.consent,
      dispose,
      flush: runner.flush,
    };
  });
};
