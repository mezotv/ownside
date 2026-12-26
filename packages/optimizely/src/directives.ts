import type { Runtime } from "./runtime.js";
import { queryValue } from "./urls.js";
import {
  cookieNames,
  getCookie,
  removeCookie,
  setCookie,
} from "./visitor-cookies.js";

const tenYears = 315_360_000;
/** Crawlers and monitors, whose visits would distort the results. */
const robots = [
  "googlebot",
  "yahoo! slurp",
  "bingbot",
  "bingpreview",
  "msnbot",
  "keynote",
  "ktxn",
  "khte",
  "gomezagent",
  "alertsite",
  "yottaamonitor",
  "pingdom.com_bot",
  "aihitbot",
  "baiduspider",
  "adsbot-google",
  "mediapartners-google",
  "applebot",
  "catchpoint",
  "phantomjs",
  "moatbot",
  "facebookexternalhit",
];
const switches = [
  "optimizely_show_preview",
  "optimizely_disable",
  "optimizely_editor",
];

/** Tell the visitor that a link with `optimizely_opt_out` has worked. */
const confirmChoice = (isOptOut: boolean) => {
  // oxlint-disable-next-line no-alert -- Opt-out links have always answered this way.
  window.alert(
    isOptOut
      ? "You have successfully opted out of Optimizely for this domain."
      : "You are NOT opted out of Optimizely for this domain."
  );
};
/** Read the choices that the address, the cookies and the browser make. */
export const readDirectives = (runtime: Runtime) => {
  const { directives, log } = runtime;
  const [level, match] = (queryValue("optimizely_log") ?? "").split(":");
  if (level) {
    log.configure(level, match);
  }
  const agent = navigator.userAgent.toLowerCase();
  if (robots.some((name) => agent.includes(name))) {
    directives.tracking = false;
  }
  const choice = queryValue("optimizely_opt_out");
  // Anyone can write a link, so an address never takes back a refusal.
  directives.optOut =
    choice === "true" || getCookie(cookieNames.optOut) === "true";
  if (choice === "true" || choice === "false") {
    confirmChoice(directives.optOut);
  }
  directives.disabled = switches.some((name) => queryValue(name) === "true");
};

/** Store the visitor's choice. A page that already runs is not interrupted. */
export const setOptOut = (runtime: Runtime, isOptOut: boolean) => {
  if (isOptOut) {
    setCookie(runtime, cookieNames.optOut, "true", { age: tenYears });
  } else {
    removeCookie(cookieNames.optOut);
  }
  runtime.directives.optOut = isOptOut;
};
