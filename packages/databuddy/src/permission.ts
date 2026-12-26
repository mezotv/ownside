import { cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

export interface PermissionOptions {
  /** Checked again before anything is stored or sent. */
  consent?: () => boolean;
  /** Stop when this cookie has another value, as `name=value`. A missing cookie allows tracking. */
  consentCookie?: string;
}
interface PrivacyHost extends Window {
  databuddyDisabled?: boolean;
  databuddyOptedOut?: boolean;
}
interface PrivacyNavigator extends Navigator {
  globalPrivacyControl?: boolean;
}

const flags = ["databuddy_opt_out", "databuddy_disabled"];

export const signalsPrivacy = () => {
  const { globalPrivacyControl }: PrivacyNavigator = navigator;
  return globalPrivacyControl === true;
};
export const hasOptedOut = () => {
  const host: PrivacyHost = window;
  return (
    signalsPrivacy() ||
    host.databuddyOptedOut === true ||
    host.databuddyDisabled === true ||
    flags.some((flag) => readStorage("localStorage", flag) === "true")
  );
};
export const storeOptOut = (optedOut: boolean) => {
  const host: PrivacyHost = window;
  host.databuddyOptedOut = optedOut;
  host.databuddyDisabled = optedOut;
  for (const flag of flags) {
    writeStorage("localStorage", flag, optedOut ? "true" : null);
  }
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
export const cookieAllows = (rule: string | undefined) => {
  if (!rule) {
    return true;
  }
  const [name = ""] = rule.split("=", 1);
  const stored = cookieEntries().find(([key]) => key === name)?.[1];
  return stored === undefined || decode(stored) === rule.slice(name.length + 1);
};

/** Combine the visitor's opt-out with the consent that the site keeps. */
export const isPermitted = ({ consent, consentCookie }: PermissionOptions) => {
  if (hasOptedOut()) {
    return false;
  }
  try {
    return cookieAllows(consentCookie) && (consent?.() ?? true);
  } catch {
    return false;
  }
};
