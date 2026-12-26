import type { Fields, Value } from "@ownside/core/values";

/** Umami's script attributes are text, so existing settings can use either form. */
type Setting = boolean | "true" | "false";

type Edited = Fields | false | null | undefined;

/** Edit a payload before it is sent, or return nothing to drop it. */
export type BeforeSend = (
  type: string,
  payload: Fields
) => Edited | Promise<Edited>;

export interface UmamiOptions {
  /** Send a page view after each navigation. Defaults to true. */
  autoPageview?: Setting;
  /** Track page views and `data-umami-event` clicks. Defaults to true. */
  autoTrack?: Setting;
  /** A function, or the name of a global function that is looked up for each payload. */
  beforeSend?: BeforeSend | string;
  /** Identify the visitor with this ID as soon as tracking starts. */
  distinctId?: string;
  /** Send nothing when the browser asks not to be tracked. Defaults to false. */
  doNotTrack?: Setting;
  /** Track only on these host names. */
  domains?: readonly string[] | string;
  /** The deployment environment stored with exceptions. Defaults to production. */
  environment?: string;
  /** Report uncaught errors and enable captureException. Defaults to false. */
  errors?: Setting;
  excludeHash?: Setting;
  excludeSearch?: Setting;
  fetchCredentials?: RequestCredentials;
  /** The collector's address. Defaults to Umami Cloud. */
  hostUrl?: string;
  /** Measure loading, responsiveness and visit duration. Defaults to false. */
  performance?: Setting;
  /** The release stored with exceptions. */
  release?: string;
  /** Change how Umami separates sessions. Takes precedence over `saltRotation`. */
  salt?: string;
  saltRotation?: "daily" | "hourly" | "monthly" | "weekly";
  tag?: string;
  websiteId: string;
}

/** Build a complete payload from the current page's fields. */
export type PayloadBuilder = (page: Fields) => Edited;

export interface ExceptionOptions {
  environment?: string;
  fingerprint?: readonly string[];
  release?: string;
  tags?: Record<string, string | number | boolean>;
}

/** Anything that JavaScript code can throw. */
export type Thrown = Error | Value;
