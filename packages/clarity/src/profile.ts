import { Dimension, Metric } from "./codes.js";
import type { Context } from "./context.js";
import type { Visitor } from "./visitor.js";

interface Hints {
  architecture?: string;
  brands?: { brand: string; version: string }[];
  mobile?: boolean;
  model?: string;
  platform?: string;
  platformVersion?: string;
}
interface Browser extends Navigator {
  connection?: { effectiveType?: string };
  deviceMemory?: number;
  globalPrivacyControl?: boolean;
  userAgentData?: {
    getHighEntropyValues?: (names: string[]) => Promise<Hints>;
  };
}

/** Whether the browser asks sites not to share the visitor's data. */
export const sendsPrivacySignal = () => {
  const browser: Browser = navigator;
  return browser.globalPrivacyControl === true;
};

export const connectionType = () => {
  const browser: Browser = navigator;
  return browser.connection?.effectiveType;
};

const describeDevice = async (
  { signal, tally }: Context,
  { userAgentData }: Browser
) => {
  const hints = await userAgentData?.getHighEntropyValues?.([
    "model",
    "platformVersion",
    "architecture",
  ]);
  if (!hints || signal.aborted) {
    return;
  }
  tally.label(Dimension.Platform, hints.platform);
  tally.label(Dimension.PlatformVersion, hints.platformVersion);
  for (const { brand, version } of hints.brands ?? []) {
    tally.label(Dimension.Brand, `${brand}~${version}`);
  }
  tally.label(Dimension.Model, hints.model);
  tally.max(Metric.MobileHint, hints.mobile ? 1 : 0);
  if (/^arm(?:64)?$/iu.test(hints.architecture ?? "")) {
    tally.max(Metric.ArmProcessor, 1);
  }
};

/** Report the page, browser and device once per run. */
export const describeProfile = (
  context: Context,
  visitor: Visitor,
  tab: string,
  address: string
) => {
  const { tally } = context;
  const browser: Browser = navigator;
  const { documentElement: page } = document;
  tally.label(Dimension.UserAgent, browser.userAgent);
  tally.label(Dimension.Title, document.title);
  tally.label(Dimension.Url, address);
  tally.label(Dimension.Referrer, document.referrer);
  tally.label(Dimension.Tab, tab);
  tally.label(Dimension.PageLanguage, page.lang);
  tally.label(Dimension.Direction, document.dir);
  tally.label(Dimension.PixelRatio, String(window.devicePixelRatio));
  tally.label(Dimension.BirthDate, String(visitor.birth));
  tally.label(Dimension.CookieVersion, String(visitor.version));
  tally.label(
    Dimension.AncestorOrigins,
    [...(location.ancestorOrigins ?? [])].join(",")
  );
  tally.label(
    Dimension.TimeZone,
    new Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  tally.label(Dimension.TimeZoneOffset, String(new Date().getTimezoneOffset()));
  tally.label(Dimension.PrivacySignal, String(sendsPrivacySignal()));
  tally.label(Dimension.Language, browser.language);
  for (const language of browser.languages.slice(0, 3)) {
    tally.label(Dimension.LanguageList, language);
  }
  tally.max(Metric.Timestamp, Math.round(Date.now()));
  tally.max(Metric.Playback, 0);
  tally.max(Metric.ShellApp, browser.userAgent.indexOf("Electron") > 0 ? 1 : 0);
  tally.max(Metric.ModelContext, "modelContext" in document ? 1 : null);
  tally.max(Metric.ConstructedZone, "Zone" in window ? 1 : null);
  tally.max(Metric.Hardware, browser.hardwareConcurrency);
  tally.max(Metric.TouchPoints, browser.maxTouchPoints);
  tally.max(
    Metric.DeviceMemory,
    browser.deviceMemory && Math.round(browser.deviceMemory)
  );
  tally.max(Metric.ScreenWidth, Math.round(screen.width));
  tally.max(Metric.ScreenHeight, Math.round(screen.height));
  tally.max(Metric.ColorDepth, Math.round(screen.colorDepth));
  tally.max(Metric.Automation, browser.webdriver ? 1 : 0);
  tally.max(Metric.Iframed, window.top === window.self ? 1 : 2);
  if (browser.userAgentData?.getHighEntropyValues) {
    return describeDevice(context, browser);
  }
  tally.label(Dimension.Platform, browser.platform);
};
