export type PropertyValue = string | number | boolean;

export interface EventOptions {
  /** Called after delivery with the HTTP status, or without a value when the event is skipped. */
  callback?: (result?: { status: number }) => void;
  meta?: Record<string, PropertyValue>;
  props?: Record<string, PropertyValue | undefined>;
}

export interface ScrollOptions {
  /** Selector for a scrolling element that replaces the window. */
  container?: string;
  /** Seconds without input after which reading time stops, from 10 to 120. Defaults to 30. */
  idleSeconds?: number;
}

export interface AhrefsOptions {
  /** Project key from Ahrefs Web Analytics. */
  key?: string;
  /** Site domain, for installations that identify the project by domain. */
  domain?: string;
  /** Event endpoint. Defaults to https://analytics.ahrefs.com/api/event. */
  endpoint?: string;
  /** Endpoint for internal errors. Derived from the event endpoint by default. */
  errorEndpoint?: string;
  /** Read a page address to report instead of the current one. A leading slash keeps the origin. */
  pageLocation?: () => string;
  /** Properties added to every event. */
  properties?: Record<string, string>;
  /** Track the first page and client-side navigation. Defaults to true. */
  autoPageViews?: boolean;
  /** Track the first page. Defaults to true. */
  pageViewOnLoad?: boolean;
  /** Also treat replaceState as navigation. Use "path" to ignore query changes. */
  pageViewOnReplace?: boolean | "path";
  /** Report link clicks. Defaults to true. */
  linkClicks?: boolean;
  /** Report form submissions. Defaults to true. */
  formSubmissions?: boolean;
  /** Report scroll depth and reading time. */
  scroll?: boolean | ScrollOptions;
  /** Report visibility changes on pages without a page view. */
  visibility?: boolean;
}

export interface PageSnapshot {
  hostname: string;
  href: string;
  protocol: string;
  title: string;
}
