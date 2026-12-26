import { quietly } from "@ownside/core/async";
import { writeStorage } from "@ownside/core/storage";

import { mainCampaignKey, originalCampaignKey } from "./attribution.js";
import { DiagnosticsStore } from "./diagnostics-store.js";
import { pageViewKey } from "./environment.js";
import { forgetIdentity } from "./identity.js";
import type { AmplitudeOptions } from "./options.js";
import { pageUrlKey } from "./page-urls.js";
import { storageKey, unsentKey } from "./settings.js";

interface Running {
  /** Closes a database that is open before it deletes it. */
  forgetDiagnostics?: (() => Promise<void>) | undefined;
  provider?: AmplitudeOptions["storageProvider"];
}

/**
 * Delete the visitor, the campaign, waiting events and stored settings of one
 * project. It needs only what the page passes to `init`, and no running client.
 */
export const forgetStored = (
  apiKey: string,
  options: AmplitudeOptions,
  {
    forgetDiagnostics = () => new DiagnosticsStore(apiKey).delete(),
    provider = options.storageProvider,
  }: Running = {}
) => {
  forgetIdentity(apiKey, options, [
    mainCampaignKey(apiKey),
    originalCampaignKey(apiKey),
  ]);
  // A provider of the page must not stop the withdrawal.
  quietly((async () => await provider?.remove(unsentKey(apiKey)))());
  writeStorage("localStorage", unsentKey(apiKey), null);
  writeStorage("localStorage", storageKey(apiKey, "remote_config"), null);
  writeStorage("sessionStorage", pageViewKey, null);
  writeStorage("sessionStorage", pageUrlKey, null);
  quietly(forgetDiagnostics());
};
