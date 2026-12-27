import type { Fields } from "@ownside/core/values";

import type { SharedOptions } from "./client.js";
import { createRunner } from "./client.js";
import { createGuideApi } from "./guide-api.js";
import type { PendoOptions } from "./settings.js";

export type { AutocaptureScope } from "./autocapture.js";
export type { AccountSettings } from "./config.js";
export { installPendo } from "./install.js";
export type { PendoInstallation, PendoInstallOptions } from "./install.js";
export type { ActiveGuide, MoveOptions } from "./guide-api.js";
export type { StepRef } from "./guide-types.js";
export type { GuideHandle, StepHandle } from "./guide-handles.js";
export type {
  GuideScript,
  GuideScriptContext,
  GuideScriptEvent,
} from "./guide-scripts.js";
export type { HelpProvider } from "./help-providers.js";
export type { CapturedEvent } from "./event-notes.js";
export type { PendoOptions, UrlTransform } from "./settings.js";

export interface PendoClientOptions extends SharedOptions {
  /** The key of your application. */
  apiKey: string;
  /**
   * False means that the visitor did not answer yet. Pendo then sends, stores and
   * deletes nothing until `consent(true)` or `consent(false)`.
   */
  consent?: boolean;
  /** The options of `pendo.initialize`, such as the visitor and the account. */
  options?: PendoOptions;
}
/** Create a Pendo client without adding `window.pendo`. */
export const createPendo = ({
  consent = true,
  options = {},
  ...shared
}: PendoClientOptions) => {
  if (!shared.apiKey) {
    throw new TypeError("Expected a Pendo API key");
  }
  // oxlint-disable-next-line no-use-before-define -- Scripts ask for the client after setup.
  const runner = createRunner({ ...shared, page: () => client });
  runner.initialize(options);
  if (consent) {
    runner.consent(true);
  } else {
    runner.hold();
  }
  const client = {
    /** Everything about guides, under the names that Pendo documents. */
    ...createGuideApi(runner.agent),
    clearSession: () => runner.run((agent) => agent.clearSession()),
    consent: runner.consent,
    dispose: runner.dispose,
    events: runner.pageEvents.api,
    flush: runner.flush,
    identify: (visitor: Fields | string, accountId?: string) =>
      runner.run((agent) => agent.identify(visitor, accountId)),
    objectMetadata: (id: string, type: string, metadata: Fields) =>
      runner.run((agent) => agent.objectMetadata(id, type, metadata)),
    pageLoad: (url?: string) => runner.run((agent) => agent.pageLoad(url)),
    segmentFlag: (name: string) =>
      runner.agent()?.segmentFlags.read(name) ?? false,
    track: (name: string, properties?: Fields) =>
      runner.run((agent) => agent.track(name, properties)),
    trackAgent: (type: string, properties?: Fields) =>
      runner.run((agent) => agent.trackAgent(type, properties)),
    updateOptions: (next: Fields) =>
      runner.run((agent) => agent.updateOptions(next)),
  };
  return client;
};
export type PendoClient = ReturnType<typeof createPendo>;
