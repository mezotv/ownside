import { libraryVersion } from "./config.js";
import type { Config } from "./options.js";
import { maskUrl, withoutHash } from "./urls.js";
import {
  detectApp,
  detectBrowser,
  detectBrowserVersion,
  detectDevice,
  detectDeviceType,
  detectSystem,
  isBotAgent,
} from "./user-agent.js";
import { presentOnly } from "./values.js";
import type { Properties } from "./values.js";

interface ClientNavigator extends Navigator {
  brave?: object;
  userAgentData?: { brands?: { brand?: string }[]; platform?: string };
}

const timezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // Some privacy tools block this lookup.
  }
};
const randomText = () => Math.random().toString(36).slice(2, 10);

/** The address of the page as the privacy options allow it to be sent. */
export const pageUrl = (config: Config) =>
  maskUrl(
    config.disable_capture_url_hashes
      ? withoutHash(location.href)
      : location.href,
    config
  );

/** The kind of device, such as Desktop or Tablet. */
export const currentDeviceType = (nav: ClientNavigator = navigator) =>
  detectDeviceType(nav.userAgent, {
    height: screen.height,
    maxTouchPoints: nav.maxTouchPoints,
    platform: nav.userAgentData?.platform,
    ratio: window.devicePixelRatio,
    width: screen.width,
  });

let cachedBrowserKey: string | undefined;
let cachedBrowserProps: Properties | undefined;

const browserProperties = (
  config: Config,
  nav: ClientNavigator = navigator
): Properties => {
  const agent = nav.userAgent;
  const hints = {
    brave: Boolean(nav.brave),
    googleSearchApp: config.detect_google_search_app,
    vendor: nav.vendor,
  };
  const key = `${agent}\0${hints.vendor}\0${Number(hints.brave)}\0${Number(hints.googleSearchApp)}\0${screen.width}x${screen.height}\0${nav.maxTouchPoints}\0${nav.userAgentData?.platform ?? ""}\0${window.devicePixelRatio}`;
  if (key === cachedBrowserKey && cachedBrowserProps) {
    return cachedBrowserProps;
  }
  const [os, osVersion] = detectSystem(agent);
  const [app, appVersion] = detectApp(agent);
  const browser = detectBrowser(agent, hints);
  const result: Properties = {
    ...presentOnly({
      $browser: browser,
      $device: detectDevice(agent),
      $device_type: currentDeviceType(nav),
      $os: os,
      $os_version: osVersion,
      $webview_app: app,
      $webview_app_version: appVersion,
    }),
    $browser_version: detectBrowserVersion(agent, browser),
    $raw_user_agent: agent.length > 1000 ? `${agent.slice(0, 997)}...` : agent,
  };
  cachedBrowserKey = key;
  cachedBrowserProps = result;
  return result;
};

export const libraryProperties = {
  $lib: "web",
  $lib_version: libraryVersion,
};

export const pageProperties = (config: Config): Properties => ({
  ...browserProperties(config),
  ...libraryProperties,
  $browser_language: navigator.language,
  $browser_language_prefix: navigator.language?.split("-")[0],
  $current_url: pageUrl(config),
  $host: location.host,
  $insert_id: randomText() + randomText(),
  $pathname: location.pathname,
  $screen_height: screen.height,
  $screen_width: screen.width,
  $sdk_dist_channel: "cdn",
  $time: Date.now() / 1000,
  $timezone: timezone(),
  $timezone_offset: new Date().getTimezoneOffset(),
  $viewport_height: window.innerHeight,
  $viewport_width: window.innerWidth,
});

export const isBot = (
  extra: readonly string[],
  nav: ClientNavigator = navigator
) =>
  isBotAgent(nav.userAgent, extra) ||
  (nav.userAgentData?.brands ?? []).some(({ brand }) =>
    isBotAgent(brand ?? "", extra)
  ) ||
  nav.webdriver;
