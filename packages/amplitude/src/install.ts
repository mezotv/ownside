import { consentGate, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { AmplitudeGlobal, AmplitudeQueue, Host } from "./global.js";
import type { AmplitudeOptions } from "./options.js";
import { Page } from "./page.js";

export interface AmplitudeInstallOptions {
  /**
   * False means that the visitor has not agreed yet. Nothing is sent, stored or
   * deleted, and the queue of the page waits for `consent(true)`.
   */
  consent?: boolean;
  /** Options for every instance that the page starts. The page's own options win. */
  defaults?: AmplitudeOptions;
}
export interface AmplitudeInstallation {
  /** The object behind `window.amplitude`. */
  readonly amplitude: AmplitudeQueue & Partial<AmplitudeGlobal>;
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
const installations = createRegistry<Host, AmplitudeInstallation>();

/** Take over the queue of Amplitude's snippet and expose `window.amplitude`. */
export const installAmplitude = (options: AmplitudeInstallOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): AmplitudeInstallation => {
    if (host.amplitude?.AmplitudeBrowser) {
      throw new TypeError("Amplitude is already installed");
    }
    const page = new Page(host, options.defaults);
    const gate = consentGate((signal) => page.start(signal));
    if (options.consent !== false) {
      gate.consent(true);
    }
    return {
      amplitude: page.root,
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
    };
  });
};
