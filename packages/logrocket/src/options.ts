import { inspect, isBoolean, isItems, isNumeric, isString } from "./items.js";
import type { Item, Items } from "./items.js";

export interface NetworkRequest {
  body?: Item;
  credentials?: string | undefined;
  headers: Record<string, string | null | undefined>;
  method: string;
  mode?: string | undefined;
  referrer?: string | undefined;
  reqId: string;
  url: string;
}
export interface NetworkResponse {
  body?: Item;
  headers: Record<string, string | null | undefined>;
  /** Missing when a fetch() call failed. */
  method?: string | undefined;
  reqId: string;
  status?: number | undefined;
  url?: string | undefined;
}
type MaybePromise<Value> = Value | Promise<Value>;

export type ConsoleLevel = "debug" | "error" | "info" | "log" | "warn";

export interface NetworkOptions {
  isEnabled?: boolean;
  /** Change a request before it is recorded. Null leaves out the request and its response. */
  requestSanitizer?: (
    request: NetworkRequest
  ) => MaybePromise<NetworkRequest | null>;
  /** Change a response before it is recorded. Null removes its headers and body. */
  responseSanitizer?: (
    response: NetworkResponse
  ) => MaybePromise<NetworkResponse | null>;
  /** Read binary XMLHttpRequest responses as text. */
  shouldParseXHRBlob?: boolean;
}
export interface ConsoleOptions {
  isEnabled?: boolean | Partial<Record<ConsoleLevel, boolean>>;
  /** Report `console.error` calls as issues. */
  shouldAggregateConsoleErrors?: boolean;
}
export interface BrowserOptions {
  /** Change page addresses before they are recorded. */
  urlSanitizer?: (url: string) => string | null | undefined;
}
export type SanitizerMode = boolean | "default";

export interface DomOptions {
  /** Time during which layout shifts count, in milliseconds. */
  CLSTrackingTimeout?: number;
  LCPCaptureInterval?: number;
  PageLoadStatsCutoff?: number;
  /** Address against which a viewer resolves relative asset addresses. */
  baseHref?: string;
  disableVisibleElement?: boolean;
  /** Do not record animations that the Web Animations API runs. */
  disableWebAnimations?: boolean;
  /** Attributes that are never recorded. */
  hiddenAttributes?: readonly string[];
  /** Selectors of elements that keep their size and lose their content. */
  hideSelectors?: readonly string[];
  imageSanitizer?: SanitizerMode;
  inputSanitizer?: SanitizerMode | "lipsum";
  /** Record the document, scrolling, input and the pointer. */
  isEnabled?: boolean;
  /** Elements with these attributes are treated like `data-private`. */
  privateAttributeBlocklist?: readonly string[];
  /** Elements with these classes are treated like `data-private`. */
  privateClassNameBlocklist?: readonly string[];
  /** Selectors of elements whose text is removed. */
  redactSelectors?: readonly string[];
  /** Page events after which a new full snapshot is taken. Zero takes none. */
  snapshotEventDelta?: number;
  textSanitizer?: SanitizerMode;
}

export interface LogRocketOptions {
  /** Record as soon as the page loads. Otherwise the session is marked as inactive. */
  autoStart?: boolean;
  activeUserPingTimeout?: number;
  /**
   * Show the unsaved survey text that the dashboard puts into the page address. Anyone who can
   * make a link to the page can then show text of their own on it.
   */
  allowGuidePreview?: boolean;
  browser?: BrowserOptions;
  bufferTimeout?: number;
  /** Origins of child frames that join the session of this page. */
  childDomains?: string | readonly string[];
  clickEffectTimeout?: number;
  connectedTabCheckInterval?: number;
  console?: ConsoleOptions;
  cookiePolicy?: "crossSite" | "lax";
  dashboardHost?: string;
  disableBusyFramesTracker?: boolean;
  dom?: DomOptions;
  enableVerboseLogging?: boolean;
  /** Ignore the session of earlier pages and other tabs. */
  forceCleanStart?: boolean;
  inactivityTimeThreshold?: number;
  /** Host of an own ingestion server. It replaces `serverURL` and `statsURL`. */
  ingestServer?: string;
  initialBufferTimeout?: number;
  limitedLookbackSize?: number;
  lookbackLoopInterval?: number;
  maxBufferedBytes?: number;
  maxWallBytes?: number;
  maxWallStreamBytes?: number;
  /** Record frames together with their parent page. */
  mergeIframes?: boolean;
  network?: NetworkOptions;
  newSessionTimeThreshold?: number;
  /** Origin of the page that embeds this frame. */
  parentDomain?: string;
  /** Store the user ID in the session cookie. */
  persistUserIdInfo?: boolean;
  /**
   * Record the bodies of requests and responses. They are left out by default, also after a
   * sanitizer returned them.
   */
  recordBodies?: boolean;
  /**
   * Record what visitors enter into fields. Pass true for all fields or a selector for some of
   * them, which also applies to the fields inside its matches. Passwords, payment cards and
   * hidden fields are never recorded.
   */
  recordInputs?: boolean | string;
  release?: string;
  /** Domain whose subdomains share sessions. */
  rootHostname?: string;
  runLoopInterval?: number;
  serverURL?: string;
  /** Add the session address to Wootric answers that the page sends. */
  shouldAugmentNPS?: boolean;
  shouldCaptureIP?: boolean;
  /** Record answers to Wootric and Delighted surveys. */
  shouldCaptureNPS?: boolean;
  /** Join the session of other tabs. */
  shouldConnectTabs?: boolean;
  /** Print warnings to the console. */
  shouldDebugLog?: boolean;
  shouldDetectExceptions?: boolean;
  /** Decide before every upload whether data can be sent. */
  shouldSendData?: () => boolean;
  statsSamplingRate?: number;
  statsURL?: string;
  uploadTimeInterval?: number;
}

export const defaultServer = "https://r.logrocket.io";
const withoutSlash = (url: string) => url.replace(/\/*$/u, "");

export type SettingKey = keyof typeof baseSettings;
const baseSettings = {
  activeUserPingTimeout: 5000,
  autoStart: true,
  bufferTimeout: 60_000,
  clickEffectTimeout: 4000,
  connectedTabCheckInterval: 100,
  dashboardHost: "https://app.logrocket.com",
  disableBusyFramesTracker: false,
  enableVerboseLogging: false,
  forceCleanStart: false,
  inactivityTimeThreshold: 1_800_000,
  initialBufferTimeout: 10_000,
  limitedLookbackSize: 10_000_000,
  lookbackLoopInterval: 1000,
  maxBufferedBytes: 50_000_000,
  maxWallBytes: 150_000_000,
  maxWallStreamBytes: 100_000_000,
  mergeIframes: false,
  newSessionTimeThreshold: 120_000,
  persistUserIdInfo: false,
  runLoopInterval: 500,
  shouldAugmentNPS: true,
  shouldCaptureIP: true,
  shouldCaptureNPS: true,
  shouldConnectTabs: true,
  shouldDebugLog: true,
  statsSamplingRate: 0.0005,
  uploadTimeInterval: 2750,
};

type Warn = (message: string) => void;
/** Accept a known setting, or warn and use the default. */
const choose = <Choice extends Item>(
  value: Item,
  choices: readonly Choice[],
  fallback: Choice,
  kind: string,
  warn: Warn
) => {
  const known = choices.find((choice) => choice === value);
  if (known !== undefined || value === undefined || value === false) {
    return known;
  }
  warn(
    `LogRocket: Invalid ${kind} '${String(value)}' specified. Switching to default. Valid options are ${choices.join(", ")}`
  );
  return fallback;
};

export const readSettings = (options: LogRocketOptions, warn: Warn) => {
  const { dom = {} } = options;
  const { ingestServer } = options;
  const defined = Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined)
  );
  const server = ingestServer ? withoutSlash(ingestServer) : defaultServer;
  const children = options.childDomains;
  const cutoffs = {
    clsTrackingTimeout: dom.CLSTrackingTimeout ?? 600_000,
    lcpCaptureInterval: dom.LCPCaptureInterval ?? 500,
    pageLoadStatsCutoff: dom.PageLoadStatsCutoff ?? 60_000,
  };
  const settings = {
    ...baseSettings,
    allowGuidePreview: false,
    ...defined,
    ...cutoffs,
    childDomains: children === undefined ? undefined : [children].flat(),
    crossSite:
      choose(
        options.cookiePolicy,
        ["lax", "crossSite"],
        "lax",
        "cookiePolicy",
        warn
      ) === "crossSite",
    dom: {
      ...dom,
      imageSanitizer: choose(
        dom.imageSanitizer,
        ["default", true],
        "default",
        "dom image sanitizer",
        warn
      ),
      inputSanitizer: choose(
        dom.inputSanitizer,
        ["lipsum", "default", true],
        "default",
        "dom text sanitizer",
        warn
      ),
      recordInputs: options.recordInputs ?? false,
      snapshotEventDelta: dom.snapshotEventDelta ?? 2500,
      textSanitizer: choose(
        dom.textSanitizer,
        ["default", true],
        "default",
        "dom text sanitizer",
        warn
      ),
    },
    network: options.network ?? {},
    parentDomain: options.parentDomain,
    release: options.release,
    rootHostname: options.rootHostname,
    serverURL: withoutSlash(options.serverURL ?? `${server}/i`),
    shouldSendData: options.shouldSendData,
    statsURL: withoutSlash(options.statsURL ?? `${server}/s`),
    urlSanitizer: options.browser?.urlSanitizer,
  };
  settings.dashboardHost = withoutSlash(settings.dashboardHost);
  return settings;
};
export type Settings = ReturnType<typeof readSettings>;

/** The options as text, which the dashboard shows next to a session. */
export const describeOptions = (
  options: LogRocketOptions,
  isReload: boolean
) => {
  const describe = (value: Item): Item => {
    if (isItems(value)) {
      const entries = Object.entries(value).map(([key, item]) => [
        key,
        describe(item),
      ]);
      const record: Items = Object.fromEntries(entries);
      return record;
    }
    if (Array.isArray(value)) {
      return value.map(describe);
    }
    return isString(value) || isNumeric(value) || isBoolean(value) || !value
      ? value
      : String(value).slice(0, 1000);
  };
  const {
    dom,
    ingestServer,
    // LogRocket does not know these three.
    allowGuidePreview: _allowGuidePreview,
    recordBodies: _recordBodies,
    recordInputs: _recordInputs,
    ...others
  } = options;
  return JSON.stringify(
    describe(
      inspect({
        ...(ingestServer && {
          serverURL: `${ingestServer}/i`,
          statsURL: `${ingestServer}/s`,
        }),
        ...others,
        ...(isReload && { initFromReload: true }),
        // The dashboard always receives these two along with other page options.
        ...(dom && {
          dom: {
            disableVisibleElement: false,
            elementThrottleOptions: {},
            ...dom,
          },
        }),
      })
    )
  );
};
