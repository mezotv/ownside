import { isCallable } from "@ownside/core/callable";
import { readStorage } from "@ownside/core/storage";

import type { BeforeSend, UmamiOptions } from "./types.js";

type Setting = UmamiOptions["autoTrack"];

export const unlessOff = (setting: Setting) => String(setting) !== "false";
export const whenOn = (setting: Setting) => String(setting) === "true";

const domainList = ({ domains = [] }: UmamiOptions) =>
  String(domains)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

interface LegacyNavigator extends Navigator {
  msDoNotTrack?: string | null;
}
interface LegacyWindow extends Window {
  doNotTrack?: string | null;
}

const prefersPrivacy = () => {
  const host: LegacyWindow = window;
  const browser: LegacyNavigator = navigator;
  const choice = host.doNotTrack || browser.doNotTrack || browser.msDoNotTrack;
  return ["1", "yes"].includes(String(choice));
};

/** Whether the page, the visitor or the settings turn tracking off. */
export const isDisabled = (options: UmamiOptions) => {
  const domains = domainList(options);
  return Boolean(
    readStorage("localStorage", "umami.disabled") ||
    (window.name === "umami.disabled" && window.top !== window) ||
    (domains.length && !domains.includes(location.hostname)) ||
    (whenOn(options.doNotTrack) && prefersPrivacy())
  );
};

/** Resolve the handler for each payload, because pages can define it late. */
export const findHandler = ({
  beforeSend,
}: UmamiOptions): BeforeSend | undefined => {
  if (!beforeSend) {
    return;
  }
  if (isCallable(beforeSend)) {
    return beforeSend;
  }
  const globals = Object.assign<Window, Record<string, BeforeSend | undefined>>(
    window,
    {}
  );
  const named = globals[String(beforeSend)];
  return isCallable(named) ? named : undefined;
};

/** Umami starts a new session whenever this value changes. */
export const sessionSalt = ({ salt, saltRotation }: UmamiOptions) => {
  if (salt || !saltRotation) {
    return salt || undefined;
  }
  const day = new Date();
  if (saltRotation === "weekly") {
    day.setUTCDate(day.getUTCDate() - day.getUTCDay());
  }
  const lengths = { daily: 10, hourly: 13, monthly: 7, weekly: 10 };
  const length = lengths[saltRotation];
  return length ? day.toISOString().slice(0, length) : undefined;
};
