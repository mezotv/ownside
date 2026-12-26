import { inspect, member } from "./items.js";
import type { Items } from "./items.js";
import type { SessionInfo } from "./session.js";
import type { Sink } from "./sink.js";

/** Versions of the original recorder that this one speaks for. */
export const scriptVersion = "27.203.0";
export const scriptSource = "https://cdn.logrocket.io/logger-1.min.js";

interface MetadataOptions {
  config: string;
  info: SessionInfo;
  isForeignFrame: boolean;
  isFrame: boolean;
  isInactive: boolean;
  isWebView: boolean;
  loadTime: number;
  logs: Items[];
  release: string | undefined;
  sdkVersion: string;
  sharesConsoleErrors: boolean;
  /** Whether stored data of another app was found. */
  skippedStored: boolean | undefined;
  sink: Sink;
}
/** The first event of a session describes the browser and the recorder. */
export const describeSession = ({
  config,
  info,
  isForeignFrame,
  isFrame,
  isInactive,
  isWebView,
  loadTime,
  logs,
  release,
  sdkVersion,
  sharesConsoleErrors,
  skippedStored,
  sink,
}: MetadataOptions): Items => {
  const page = inspect(window);
  const has = (name: string) => Boolean(member(page, name));
  return {
    browserInfo: {
      href: sink.sanitizeUrl(location.href),
      language: navigator.language,
      platform: navigator.platform,
      referrer: sink.sanitizeUrl(document.referrer),
      useragent: navigator.userAgent,
      version: navigator.appVersion,
    },
    isInactive,
    outsideIntegrations: {
      hasDesk: has("Desk"),
      hasIntercom: has("Intercom"),
      hasZendesk: has("zE"),
      hasZendeskChat: has("$zopim"),
    },
    release,
    replayType: "DOM",
    scriptSrc: scriptSource,
    scriptVersion,
    sdkOptions: { shouldAggregateConsoleErrors: sharesConsoleErrors },
    sdkState: {
      config,
      isCrossDomainIframe: isForeignFrame,
      isIframe: isFrame,
      isWebView,
      loadTime,
      logs,
      originalStartTime: info.originalStartTime,
      skippedExistingPersistedData: skippedStored,
      startTime: info.startTime,
    },
    sdkVersion,
  };
};
