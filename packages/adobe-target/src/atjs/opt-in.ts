import { isCallable } from "@ownside/core/callable";

import type { Config } from "./settings.js";
import type { TargetHost } from "./types.js";

export const notOptedIn = "Adobe Target is not opted in";

/** Ask Adobe's opt-in service, when the settings demand it and the page has it. */
export const createOptIn = (host: TargetHost, settings: () => Config) => {
  const service = () => {
    const found = settings().optinEnabled ? host.adobe?.optIn : undefined;
    return isCallable(found?.fetchPermissions) && isCallable(found.isApproved)
      ? found
      : undefined;
  };
  const allows = (category: "ANALYTICS" | "TARGET") => {
    const found = service();
    return !found || found.isApproved(found.Categories?.[category]);
  };
  return {
    allowsAnalytics: () => allows("ANALYTICS"),
    allowsTarget: () => allows("TARGET"),
    /** Wait for the visitor's choice. A refusal rejects. */
    async whenAllowed() {
      const found = service();
      if (!found || allows("TARGET")) {
        return;
      }
      const { promise, reject, resolve } = Promise.withResolvers<null>();
      found.fetchPermissions(() => {
        if (allows("TARGET")) {
          resolve(null);
        } else {
          reject(new Error(notOptedIn));
        }
      }, true);
      await promise;
    },
  };
};
export type OptIn = ReturnType<typeof createOptIn>;
