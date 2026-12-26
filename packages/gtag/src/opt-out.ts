import { cookieValues } from "./cookies.js";

interface OptOutHost extends Window {
  external: External & { _gaUserPrefs?: unknown };
  _gaUserPrefs?: { ioo?: () => boolean };
}

const attribute = "data-google-analytics-opt-out";

const flagged = (host: Window, name: string) =>
  Boolean(Object.getOwnPropertyDescriptor(host, name)?.value);

/** Browsers without room for a script leave the add-on's answer here. */
const optedOutOutside = ({ external }: OptOutHost) => {
  try {
    return external._gaUserPrefs === "oo";
  } catch {
    return false;
  }
};

/** Follow every switch that turns Google Analytics off for a visitor or a page. */
export const optedOut = (property: string, host: OptOutHost = window) =>
  flagged(host, `ga-disable-${property}`) ||
  host._gaUserPrefs?.ioo?.() === true ||
  optedOutOutside(host) ||
  document.documentElement.hasAttribute(attribute) ||
  document.querySelector("#__gaOptOutExtension") !== null ||
  cookieValues("AMP_TOKEN").includes("$OPT_OUT");
