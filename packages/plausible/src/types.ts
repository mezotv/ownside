export type PropertyValue = string | number | boolean | null | undefined;
export type Properties = Record<string, PropertyValue>;

export interface Revenue {
  amount?: number | string;
  currency?: string;
}

export interface EventResult {
  error?: Error;
  status?: number;
}

export interface EventOptions {
  /** Called with the HTTP status or error, or without a value when the event is skipped. */
  callback?: (result?: EventResult) => void;
  /** Set to false to keep the event from affecting the bounce rate. */
  interactive?: boolean;
  /** Extra data accepted by the older script variants. */
  meta?: Properties;
  props?: Properties;
  revenue?: Revenue;
  /** Address to report instead of the current page. */
  url?: string;
  /** Short name of the url option. */
  u?: string;
}

/** The event body that Plausible receives. */
export interface EventPayload {
  /** Revenue. */
  $?: Revenue;
  /** Site domain. */
  d: string;
  /** Set to 1 when the fragment is part of the page address. */
  h?: 1;
  /** False when the event does not count as interaction. */
  i?: false;
  /** Extra data as JSON. */
  m?: string;
  /** Event name. */
  n: string;
  /** Custom properties. */
  p?: Properties;
  /** Referrer. */
  r: string | null;
  /** Page address. */
  u: string;
  /** Script version. */
  v: number;
}

/** Scroll depth and foreground time for a page view. */
export interface EngagementPayload extends Pick<
  EventPayload,
  "d" | "h" | "p" | "u" | "v"
> {
  /** Milliseconds in the foreground. */
  e: number;
  n: "engagement";
  /** Scroll depth as a percentage. */
  sd: number;
}

export interface FileDownloadOptions {
  /** Extensions, without the dot, that replace the standard list. */
  fileExtensions?: readonly string[];
  /** Extensions that extend the standard list. */
  addFileExtensions?: readonly string[];
}

export interface InitOptions {
  /** Report page views automatically. Defaults to true. */
  autoCapturePageviews?: boolean;
  /** Report from localhost and from automated browsers. */
  captureOnLocalhost?: boolean;
  /** Properties added to every event, or a function of the event name. */
  customProperties?: Properties | ((eventName: string) => Properties);
  /** Event endpoint. Defaults to https://plausible.io/api/event. */
  endpoint?: string;
  /** Path patterns whose page views are never reported. */
  exclude?: readonly string[];
  /** Report clicks on links to downloadable files. */
  fileDownloads?: boolean | FileDownloadOptions;
  /** Report valid form submissions. */
  formSubmissions?: boolean;
  /** Treat the fragment as part of the page address. */
  hashBasedRouting?: boolean;
  /** Path patterns to report. Other page views are skipped. */
  include?: readonly string[];
  /** Name exposed as window.plausible.s. */
  lib?: string;
  /** Explain skipped events in the console. Defaults to true. */
  logging?: boolean;
  /** Report clicks on links to other hosts. */
  outboundLinks?: boolean;
  /** Change an event before it is sent, or return nothing to drop it. */
  transformRequest?: (
    payload: EventPayload
  ) => EventPayload | null | undefined | false;
}

export interface PlausibleOptions extends InitOptions {
  /** Site domain as registered in Plausible. */
  domain: string;
}

export type Track = (name: string, options?: EventOptions) => void;
