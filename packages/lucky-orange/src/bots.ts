import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import { engineOf, isAndroid, kindOf } from "./browser.js";
import type { Context } from "./context.js";

const longestIdle = 5000;
const idleDelay = 1000;
const headless = "headless_chrome";
const unknown = "unknown";

/** The kind of bot, or undefined for a browser that looks normal. */
type Check = () => Promise<string | undefined> | string | undefined;
interface ElectronProcess {
  type?: string;
  versions?: Record<string, string | undefined>;
}
type Traces = readonly [
  kind: string,
  onWindow: readonly (RegExp | string)[],
  onDocument?: readonly string[],
];

// Automation tools leave these names on the window or the document.
const traces: readonly Traces[] = [
  ["awesomium", ["awesomium"]],
  ["cef", ["RunPerfTest"]],
  ["cefsharp", ["CefSharp"]],
  ["coachjs", ["emit"]],
  ["fminer", ["fmget_targets"]],
  ["geb", ["geb"]],
  ["nightmarejs", ["__nightmare", "nightmare"]],
  ["phantomas", ["__phantomas"]],
  ["phantomjs", ["callPhantom", "_phantom"]],
  ["rhino", ["spawn"]],
  [
    "selenium",
    [
      "_Selenium_IDE_Recorder",
      "_selenium",
      "calledSelenium",
      /^[a-z]{3}_.*_(?:Array|Promise|Symbol)$/u,
    ],
    ["__selenium_evaluate", "selenium-evaluate", "__selenium_unwrapped"],
  ],
  ["webdriverio", ["wdioElectron"]],
  [
    "webdriver",
    [
      "webdriver",
      "__webdriverFunc",
      "__lastWatirAlert",
      "__lastWatirConfirm",
      "__lastWatirPrompt",
      "_WEBDRIVER_ELEM_CACHE",
      "ChromeDriverw",
    ],
    [
      "__webdriver_script_fn",
      "__webdriver_script_func",
      "__webdriver_script_function",
      "__driver_evaluate",
      "__webdriver_evaluate",
      "__fxdriver_evaluate",
      "__driver_unwrapped",
      "__webdriver_unwrapped",
      "__fxdriver_unwrapped",
      "$cdc_asdjflasutopfhvcZLmcf",
      "$cdc_asdjflasutopfhvcZLmcfl_",
      "$chrome_asyncScriptInfo",
      "__$webdriverAsyncExecutor",
    ],
  ],
  [headless, ["domAutomation", "domAutomationController"]],
];

const matchAgent = (
  text: string,
  kinds: readonly (readonly [RegExp, string])[]
) => kinds.find(([pattern]) => pattern.test(text))?.[1];

/** The length of the source text of a native function differs by engine. */
const checkEval = () => {
  const { length } = String(
    Object.getOwnPropertyDescriptor(window, "eval")?.value
  );
  const engine = engineOf();
  const suits =
    engine === "unknown" ||
    (length !== 33 && length !== 37 && length !== 39) ||
    (length === 33 && engine === "chromium") ||
    (length === 37 && (engine === "gecko" || engine === "webkit"));
  return suits ? undefined : unknown;
};
const checkPermissions = async () => {
  if (kindOf() !== "chrome") {
    return;
  }
  const { state } = await navigator.permissions.query({
    name: "notifications",
  });
  return Notification.permission === "denied" && state === "prompt"
    ? headless
    : undefined;
};
const checkPlugins = () =>
  kindOf() === "chrome" &&
  engineOf() === "chromium" &&
  !isAndroid() &&
  navigator.plugins.length === 0
    ? headless
    : undefined;
const checkGraphics = () => {
  const context = document.createElement("canvas").getContext("webgl");
  return context?.getParameter(context.VENDOR) === "Brian Paul" &&
    context.getParameter(context.RENDERER) === "Mesa OffScreen"
    ? headless
    : undefined;
};
const checkMimeTypes = () => {
  const { mimeTypes } = navigator;
  const isGenuine =
    Object.getPrototypeOf(mimeTypes) === MimeTypeArray.prototype &&
    [...mimeTypes].every(
      (type) => Object.getPrototypeOf(type) === MimeType.prototype
    );
  return isGenuine ? undefined : unknown;
};
const checkTraces = () => {
  const onWindow = Object.getOwnPropertyNames(window);
  const onDocument = Object.getOwnPropertyNames(document);
  return traces.find(
    ([, names, documentNames = []]) =>
      names.some((name) =>
        name instanceof RegExp
          ? onWindow.some((known) => name.test(known))
          : onWindow.includes(name)
      ) || documentNames.some((name) => onDocument.includes(name))
  )?.[0];
};

const checks: readonly Check[] = [
  () =>
    matchAgent(navigator.appVersion, [
      [/headless/iu, headless],
      [/electron/iu, "electron"],
      [/slimerjs/iu, "slimerjs"],
    ]),
  () =>
    document.documentElement
      .getAttributeNames()
      .some((name) => ["driver", "selenium", "webdriver"].includes(name))
      ? "selenium"
      : undefined,
  () =>
    /PhantomJS/iu.test(new Error("trace").stack ?? "")
      ? "phantomjs"
      : undefined,
  checkEval,
  () =>
    navigator.languages.length === 0 && !navigator.language
      ? headless
      : undefined,
  checkPermissions,
  () => (navigator.plugins instanceof PluginArray ? undefined : headless),
  checkPlugins,
  () => {
    const page: Omit<Window, "process"> & { process?: ElectronProcess } =
      window;
    return page.process?.type === "renderer" || page.process?.versions?.electron
      ? "electron"
      : undefined;
  },
  () =>
    matchAgent(navigator.userAgent, [
      [/PhantomJS/iu, "phantomjs"],
      [/Headless/iu, headless],
      [/Electron/iu, "electron"],
      [/slimerjs/iu, "slimerjs"],
    ]),
  () => (navigator.webdriver ? headless : undefined),
  checkGraphics,
  () =>
    "external" in window && /Sequentum/iu.test(String(window.external))
      ? "sequentum"
      : undefined,
  () =>
    document.hasFocus() && window.outerWidth === 0 && window.outerHeight === 0
      ? headless
      : undefined,
  checkMimeTypes,
  () =>
    ["chrome", "opera", "safari", "wechat"].includes(kindOf()) &&
    navigator.productSub !== "20030107"
      ? unknown
      : undefined,
  checkTraces,
];

/** The last matching check names the bot. */
export const findBot = async () => {
  const found = await Promise.all(
    checks.map(async (check) => {
      try {
        return await check();
      } catch {
        // The browser does not have this feature.
      }
    })
  );
  return found.findLast((kind) => kind !== undefined);
};

/** Count visits of bots. People send nothing here. */
export const reportBots = ({ hosts, settings, signal }: Context) => {
  const run = async () => {
    const botKind = await findBot();
    if (botKind === undefined || signal.aborted) {
      return;
    }
    const siteId = encodeURIComponent(settings.getSiteId());
    await quietly(
      fetch(`https://${hosts.settings}/bot-metrics/${siteId}`, {
        body: JSON.stringify({ bot: true, botKind, status: "success" }),
        headers: { "Content-Type": "text/plain" },
        method: "POST",
        signal,
      })
    );
  };
  if ("requestIdleCallback" in window) {
    const handle = requestIdleCallback(run, {
      timeout: longestIdle,
    });
    signal.addEventListener("abort", () => cancelIdleCallback(handle), {
      once: true,
    });
  } else {
    later(signal, idleDelay, run);
  }
};
