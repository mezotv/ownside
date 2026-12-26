import type { Fields } from "@ownside/core/values";

import type { ZendeskLabels } from "./labels.js";

/** `functional` keeps the conversation but sends no analytics. */
export type ZendeskStorage = "all" | "functional" | "none";

export interface ZendeskCall {
  lineId: string;
  /** Pass this token to the calling library that you ship. */
  token: string;
  recordingConsent?: "opted_in" | "opted_out";
}
export interface ZendeskCallHandlers {
  onConnect: () => void;
  onEnd: () => void;
  onFail: () => void;
}
export interface ActiveCall {
  hangUp: () => void;
  mute: (muted: boolean) => void;
}

export interface ZendeskOptions {
  /** The key in the address of the Zendesk snippet. */
  key: string;
  /** Pass false to wait for `consent(true)`. The default is true. */
  consent?: boolean;
  /** What the browser may store. The default is `all`. */
  storage?: ZendeskStorage;
  /** Use this configuration instead of fetching it from Zendesk. */
  configuration?: Fields;
  labels?: Partial<ZendeskLabels>;
  /**
   * Let `?extensionTest=` in the page address choose the bot that answers, to
   * try one from the Zendesk admin center. The default is false.
   */
  extensionTest?: boolean;
  /** Report clicks, scrolling and sections when the account asks for them. */
  commerceSignals?: boolean;
  /** Solve the challenge of a protected account and return its token. */
  captcha?: (action: string, siteKey: string) => Promise<string>;
  /** Place a voice call. Without it, voice actions are not offered. */
  dial?: (call: ZendeskCall, handlers: ZendeskCallHandlers) => ActiveCall;
  /** Handle links that the messenger would open. Return true when handled. */
  onLink?: (url: string) => boolean;
}

const keyPattern = /^[\w-]{1,100}$/u;

export const checkOptions = (options: ZendeskOptions) => {
  if (!keyPattern.test(options.key)) {
    throw new TypeError("Zendesk needs the key from its snippet");
  }
  return options;
};
