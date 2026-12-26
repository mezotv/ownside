import type { Fields } from "@ownside/core/values";

import type { IntercomLabels } from "./labels.js";

export type IntercomRegion = "us" | "eu" | "au";

/** Settings of `window.intercomSettings`. Unknown names are sent as custom attributes. */
export type IntercomSettings = Fields;

export interface IntercomOptions {
  appId: string;
  /** Region of the workspace. */
  region?: IntercomRegion;
  /** API address of the workspace. It wins over `region`. */
  apiBase?: string;
  /** Start only when this is not false. */
  consent?: boolean;
  settings?: IntercomSettings;
  /**
   * Show help center articles in a sandboxed Intercom frame, which runs
   * Intercom's code on its own origin. Off by default: the messenger shows the
   * description and a link to the public article.
   */
  articleFrame?: boolean;
  /** Draw no launcher, whatever the workspace settings say. */
  launcher?: boolean;
  /**
   * Send the cookies `_mkto_trk` and `hubspotutk` to a workspace that has the
   * Marketo or HubSpot integration. Off by default.
   */
  enrichmentCookies?: boolean;
  /**
   * Send the visible text of one element with each message, when the workspace
   * asks for page data. `root` is a CSS selector. Off by default.
   */
  pageData?: { root: string };
  /**
   * Let a support link with `intercom_session_recording` in its address offer to
   * record the screen. Intercom's page records in a new window, and receives the
   * requests and realtime messages of this messenger. Off by default.
   */
  sessionRecorder?: boolean;
  labels?: Partial<IntercomLabels>;
  /** Handle links that the messenger would open. Return true to stop the default. */
  onLink?: (url: string) => boolean;
}

export const regionBase = (region: IntercomRegion = "us") =>
  `https://api-iam${region === "us" ? "" : `.${region}`}.intercom.io`;

export const checkOptions = (options: IntercomOptions) => {
  if (!/^[\da-z]+$/iu.test(options.appId)) {
    throw new TypeError("Intercom needs the workspace app ID");
  }
  if (options.apiBase && !URL.canParse(options.apiBase)) {
    throw new TypeError("The Intercom apiBase must be an absolute URL");
  }
  return options;
};
