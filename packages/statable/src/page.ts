import { readStorage } from "@ownside/core/storage";

interface PrivateNavigator extends Navigator {
  globalPrivacyControl?: boolean;
  msDoNotTrack?: string | null;
}
interface Host extends Window {
  Cypress?: object;
  doNotTrack?: string | null;
}

/** Statable honors the browser's privacy signals and a local opt-out. */
export const trackingAllowed = () => {
  const browser: PrivateNavigator = navigator;
  const host: Host = window;
  if (browser.webdriver || host.Cypress || browser.globalPrivacyControl) {
    return false;
  }
  const choice = browser.doNotTrack || host.doNotTrack || browser.msDoNotTrack;
  return (
    choice !== "1" &&
    choice !== "yes" &&
    readStorage("localStorage", "analytics_ignore") !== "true"
  );
};

export const pageHeight = () =>
  Math.max(
    document.body?.scrollHeight ?? 0,
    document.documentElement?.scrollHeight ?? 0
  );

/** A page can declare its HTTP status, for example on an error page. */
export const readStatus = () => {
  const text = document
    .querySelector('meta[name="status:code"]')
    ?.getAttribute("content");
  const status = Number(/^\s*\d+/u.exec(text ?? "")?.[0] ?? 0);
  return status > 0 ? status : undefined;
};
