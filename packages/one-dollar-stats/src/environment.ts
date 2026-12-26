import type { OneDollarStatsOptions } from "./types.js";

interface DesktopHost extends Window {
  NL_VERSION?: string;
  __TAURI_INTERNALS__?: { invoke?: () => void };
  __TAURI_IPC__?: () => void;
  nw?: { App?: object };
}

const loopback = /^localhost$|^127(?:\.\d+){0,2}\.\d+$|^\[::1?\]$/u;

/** Desktop frameworks serve the app from local addresses, so they are not development pages. */
const isDesktop = () => {
  const host: DesktopHost = window;
  const { hostname, protocol } = location;
  return (
    navigator.userAgent.includes("Electron/") ||
    host.__TAURI_INTERNALS__?.invoke !== undefined ||
    host.__TAURI_IPC__ !== undefined ||
    ["tauri:", "wails:"].includes(protocol) ||
    ["tauri.localhost", "wails.localhost"].includes(hostname) ||
    host.NL_VERSION !== undefined ||
    Boolean(host.nw?.App)
  );
};

export const readEnvironment = () => {
  const desktop = isDesktop();
  const { hostname, protocol } = location;
  const web = ["http:", "https:"].includes(protocol);
  const local =
    !desktop && ((web && loopback.test(hostname)) || protocol === "file:");
  return { desktop, local };
};
type Environment = ReturnType<typeof readEnvironment>;

export const debugMode = (
  { devmode = false }: OneDollarStatsOptions,
  { desktop, local }: Environment
) => devmode && (desktop || local);

const agents = [
  "Google-InspectionTool",
  "Google-Read-Aloud",
  "Google-PageRenderer",
  "GoogleOther",
  "Mediapartners-Google",
  "BingPreview",
  String.raw`Yeti\/`,
  "ChatGPT-User",
  "Claude-User",
  "Perplexity-User",
  "MistralAI-User",
  "anthropic-ai",
  "cohere-ai",
  "facebookexternalhit",
  "vkShare",
  "Embedly",
  String.raw`^WhatsApp\/`,
  "Chrome-Lighthouse",
  "GTmetrix",
  String.raw`PTST\/`,
  "StatusCake",
  "Site24x7",
  "DatadogSynthetics",
  "Checkly",
  "Siteimprove",
  "Prerender",
  "Rendertron",
  "HeadlessChrome",
  "PhantomJS",
  "Selenium",
  "Puppeteer",
  String.raw`Cypress\/`,
  String.raw`jsdom\/`,
  // Matches words that end in "bot", except for "Cubot" phones.
  "(?:^|[^u])bot(?![a-z])",
  "crawl",
  "spider",
  "slurp",
  "fetch",
  "archiver",
];
const botAgent = new RegExp(agents.join("|"), "iu");

const automationGlobals = [
  "__selenium_unwrapped",
  "__selenium_evaluate",
  "__webdriver_evaluate",
  "__webdriver_script_fn",
  "__webdriver_script_func",
  "__webdriver_script_function",
  "__fxdriver_evaluate",
  "__fxdriver_unwrapped",
  "_Selenium_IDE_Recorder",
  "__puppeteer_evaluation_script__",
  "callPhantom",
  "_phantom",
  "__nightmare",
  "__playwright",
  "__pw_manual",
  "__casper",
  "__testcafe",
  "Cypress",
  "domAutomation",
  "domAutomationController",
];

export const isBot = ({ desktop }: Environment) => {
  const { userAgent, webdriver } = navigator;
  return (
    (!desktop && (!userAgent || botAgent.test(userAgent))) ||
    webdriver ||
    automationGlobals.some(
      (name) => Object.getOwnPropertyDescriptor(window, name) !== undefined
    )
  );
};
