import { later } from "@ownside/core/client";
import { isText } from "@ownside/core/values";

import type { Matomo } from "../matomo.js";
import {
  isSampled,
  PluginTrackers,
  queueCall,
  runAsyncInit,
} from "../plugin-host.js";
import { TrackerSwitch } from "../tracker-switch.js";
import type { Tracker } from "../tracker.js";
import { encode } from "../url.js";
import { CrashLog } from "./crash-log.js";
import type { Crash } from "./crash-log.js";
import {
  absolute,
  comesFrom,
  isExtension,
  mapStack,
  nameInline,
  placeOf,
} from "./stack.js";

/** An error that a page caught, with details for Matomo. */
export interface ReportedError {
  category?: string;
  message?: string;
  stack?: string;
  type?: string;
}
type StackHook = (
  stack: string | null | undefined,
  done: (stack?: string | null) => void
) => void;
type SourceHook = (source: string | undefined) => string | undefined;
type Position = number | string | null | undefined;

const mostCrashes = 50;
const defaultDelay = 60_000;
const defaultSample = 5;

/** Pages can throw or reject with anything. */
const readThrown = (thrown: ErrorEvent["error"]): ReportedError =>
  // SAFETY: Every member is optional, and only its members are read.
  thrown as ReportedError;
/** The class of an error. Plain records have none. */
const typeOf = (error: ReportedError) => {
  const name = error.constructor?.name;
  return name === "Object" ? "" : name;
};
const detailsOf = (pairs: readonly (readonly [string, Position])[]) =>
  pairs
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([name, value]) => `&${name}=${encode(value)}`)
    .join("");
const listOfDomains = (domains: string | readonly string[]) => [domains].flat();

/** Report errors on the page. Pages see it as Matomo.CrashAnalytics. */
export class CrashAnalytics {
  readonly #log = new CrashLog();
  readonly #matomo: Matomo;
  readonly #resources = new Map<string, string>();
  readonly #trackers: PluginTrackers;
  readonly #waiting = new Map<number, { request: string; tracker: Tracker }>();
  /** Crashes that an account ignores, as digests for each site. */
  readonly ignored = {
    assign: (digests: Record<string, readonly string[]>) =>
      this.#log.ignore(digests),
  };
  #category = "";
  #crashes: Crash[] = [];
  #delay = defaultDelay;
  #enabled = true;
  #excluded: readonly string[] | null = null;
  #included: readonly string[] | null = null;
  #most = mostCrashes;
  #rate = 100;
  #sample = defaultSample;
  #sendsStack = true;
  #sourceHook: SourceHook | undefined;
  #stackHook: StackHook | undefined;
  #tracksAnonymous = false;
  #tracksExtensions = false;
  #tracksUncaught = true;
  #turn = 0;

  constructor(matomo: Matomo) {
    this.#matomo = matomo;
    this.#trackers = new PluginTrackers(matomo);
  }

  setUp(tracker: Tracker) {
    tracker.CrashAnalytics ??= new TrackerSwitch(() => this.#enabled);
  }

  start() {
    runAsyncInit("CrashAnalytics");
    if (this.#log.keepsOne) {
      this.#log.isSampled = Math.floor(Math.random() * 100) + 1 <= this.#sample;
      later(this.#matomo.signal, this.#delay, () => this.#log.draw());
    }
  }

  /** Send crashes that wait for a stack trace when the page closes. */
  leave() {
    for (const prepared of this.#waiting.values()) {
      this.#log.send(prepared);
    }
    this.#waiting.clear();
    this.#log.draw();
  }

  #report(error: ReportedError, place: readonly Position[] = []) {
    const call = [
      error.message ?? null,
      error.type ?? null,
      this.#category,
      error.stack ?? null,
      ...place,
    ];
    if (this.#trackers.list.length === 0) {
      queueCall(this.#matomo, ["CrashAnalytics::trackCrash", ...call]);
      return;
    }
    const [source, line, column] = place;
    this.trackCrash(
      error.message,
      error.type,
      this.#category,
      error.stack,
      isText(source) ? source : null,
      line,
      column
    );
  }

  /** Report an error that nothing on the page caught. */
  onError({ colno, error, filename, lineno, message }: ErrorEvent) {
    if (!this.#tracksUncaught) {
      return;
    }
    const place = [filename, lineno, colno];
    if (error) {
      const thrown = readThrown(error);
      const { message: text, stack } = thrown;
      this.#report(
        {
          ...(text && { message: text }),
          ...(stack && { stack }),
          type: typeOf(thrown),
        },
        place
      );
    } else {
      const stack = filename ? `${filename}:${lineno}:${colno}` : undefined;
      this.#report({ message, ...(stack && { stack }) }, place);
    }
  }

  onRejection({ reason }: PromiseRejectionEvent) {
    if (!this.#tracksUncaught || reason === undefined || reason === null) {
      return;
    }
    const thrown = readThrown(reason);
    const { message, stack } = thrown;
    this.#report({
      message: reason ? message || String(reason) : "unknown reason",
      ...(stack && { stack }),
      type: typeOf(thrown) ?? "",
    });
  }

  #isIncluded(
    stack: string | null | undefined,
    uri: string | null | undefined
  ) {
    return (
      !this.#included?.length || comesFrom(this.#included, stack, uri) !== false
    );
  }
  #isExcluded(
    stack: string | null | undefined,
    uri: string | null | undefined
  ) {
    return this.#excluded !== null && comesFrom(this.#excluded, stack, uri);
  }

  #isWanted(stack: string | null | undefined, uri: string | null | undefined) {
    return (
      this.#isIncluded(stack, uri) &&
      !this.#isExcluded(stack, uri) &&
      isSampled(this.#rate)
    );
  }

  /** Pages can name the original address of a bundled script. */
  #readResources() {
    for (const script of document.querySelectorAll<HTMLScriptElement>(
      "script[src][data-matomo-resource]"
    )) {
      this.#resources.set(script.src, script.dataset.matomoResource ?? "");
    }
  }
  readonly #rename = (uri: string) =>
    nameInline(this.#resources.get(absolute(uri)) || uri);

  #isTracked(source: string | undefined) {
    return (
      (this.#tracksExtensions || !isExtension(source)) &&
      (this.#tracksAnonymous || source?.trim() !== "<anonymous>")
    );
  }

  #send(parameters: string, stack: string | null | undefined) {
    for (const tracker of this.#trackers.list) {
      const settings = tracker.CrashAnalytics;
      if (settings?.isEnabled() && settings.requests < this.#most) {
        this.#prepare(tracker, parameters, stack);
      }
    }
  }

  #prepare(
    tracker: Tracker,
    parameters: string,
    stack: string | null | undefined
  ) {
    const request = tracker.getRequest(parameters);
    if (!this.#stackHook) {
      this.#log.send({ request, tracker });
      return;
    }
    this.#turn += 1;
    const turn = this.#turn;
    this.#waiting.set(turn, { request, tracker });
    this.#stackHook(stack, (changed) => {
      if (!this.#waiting.delete(turn)) {
        return;
      }
      this.#log.send({
        request:
          changed === undefined || changed === null
            ? request
            : request.replace(
                /&cra_st=[^&]*/u,
                () => `&cra_st=${encode(changed)}`
              ),
        tracker,
      });
    });
  }

  /** Report a crash. Matomo sends each one once for a page view. */
  trackCrash(
    message: string | null | undefined,
    type?: string | null,
    category?: string | null,
    trace?: string | null,
    uri?: string | null,
    line?: Position,
    column?: Position
  ) {
    if (!message || !isText(message) || !this.#isWanted(trace, uri)) {
      return;
    }
    this.#readResources();
    const stack = trace && mapStack(trace, this.#rename);
    const place = placeOf(stack);
    const found = (uri && this.#rename(uri)) || place?.uri;
    if (!this.#isTracked(found)) {
      return;
    }
    const source = this.#sourceHook ? this.#sourceHook(found) : found;
    if (this.hasTrackedCrashAlready(message, stack, source)) {
      return;
    }
    this.#crashes.push({ message, resource_uri: source, stack });
    const details = detailsOf([
      ["cra_st", (this.#sendsStack && stack) || null],
      ["cra_ct", category || null],
      ["cra_tp", type || null],
      ["cra_ru", source || null],
      ["cra_rl", line ?? place?.line],
      ["cra_rc", column ?? place?.column],
    ]);
    this.#send(`ca=1&cra=${encode(message)}${details}`, stack);
  }

  /** Report an error that the page caught. */
  trackJsError(error: Error | ReportedError, category?: string) {
    // SAFETY: Pages add a type and a category to errors.
    const details = error as ReportedError;
    this.trackCrash(
      details.message,
      details.type || typeOf(details),
      category || details.category,
      details.stack
    );
  }

  hasTrackedCrashAlready(
    message: string,
    stack?: string | null,
    source?: string
  ) {
    return this.#crashes.some(
      (crash) =>
        crash.message === message &&
        (crash.stack === stack ||
          (crash.resource_uri === "inline" && source === "inline"))
    );
  }
  getTrackedCrashesInPageview() {
    return this.#crashes;
  }
  clearTrackedCrashes() {
    this.#crashes = [];
    for (const { CrashAnalytics: settings } of this.#trackers.list) {
      if (settings) {
        settings.requests = 0;
      }
    }
  }

  enable() {
    this.#enabled = true;
  }
  disable() {
    this.#enabled = false;
  }
  isCrashAnalyticsEnabled() {
    return this.#enabled;
  }
  trackUncaughtErrors() {
    this.#tracksUncaught = true;
  }
  doNotTrackUncaughtErrors() {
    this.#tracksUncaught = false;
  }
  enableStackTraceLogging() {
    this.#sendsStack = true;
  }
  disableStackTraceLogging() {
    this.#sendsStack = false;
  }
  trackAnonymousSource() {
    this.#tracksAnonymous = true;
  }
  doNotTrackAnonymousSource() {
    this.#tracksAnonymous = false;
  }
  trackBrowserExtensionCrashes() {
    this.#tracksExtensions = true;
  }
  doNotTrackBrowserExtensions() {
    this.#tracksExtensions = false;
  }
  setCrashCategory(category: string) {
    this.#category = category;
  }
  setMaxNoOfCrashRequestsAllowed(most: number) {
    this.#most = most;
  }
  /** Report this percentage of crashes. */
  setSampleRate(rate: number) {
    this.#rate = Math.min(Math.max(rate, 0), 100);
  }
  getSampleRate() {
    return this.#rate;
  }
  onlyTrackSourcesWithDomain(domains?: string | readonly string[] | null) {
    this.#included = domains ? listOfDomains(domains).filter(Boolean) : null;
  }
  doNotTrackSourcesWithDomain(domains: string | readonly string[] | null) {
    this.#excluded = domains === null ? null : listOfDomains(domains);
  }

  /** Change stack traces, for example with source maps, before Matomo sends them. */
  customizeStackTraces(hook: StackHook) {
    this.#stackHook = hook;
  }
  customiseStackTraces(hook: StackHook) {
    this.#stackHook = hook;
  }
  customizeResourceUri(hook: SourceHook) {
    this.#sourceHook = hook;
  }
  customiseResourceUri(hook: SourceHook) {
    this.#sourceHook = hook;
  }

  /** Keep crashes and send only one, for a small sample of visitors. */
  enableLogToArrayFirst() {
    this.#log.keepsOne = true;
  }
  isLogToArrayEnabled() {
    return this.#log.keepsOne;
  }
  processArrayOnce() {
    this.#log.draw();
  }
  setProcessArrayAfter(milliseconds: number) {
    this.#delay = milliseconds;
  }
  getProcessArrayAfter() {
    return this.#delay;
  }
  setMaxRandomValueForUserInSample(percentage: number) {
    this.#sample = percentage;
  }
  getMaxRandomValueForUserInSample() {
    return this.#sample;
  }

  setMatomoTrackers(trackers: Tracker | Tracker[] | null) {
    this.#trackers.choose(trackers);
  }
  getMatomoTrackers() {
    return this.#trackers.list;
  }
}

/** Report errors like Matomo's Crash Analytics plugin. */
export const crashAnalytics = (matomo: Matomo) => {
  const plugin = new CrashAnalytics(matomo);
  const { signal } = matomo;
  matomo.CrashAnalytics = plugin;
  matomo.addPlugin("CrashAnalytics", {
    log: () => plugin.clearTrackedCrashes(),
    unload: () => plugin.leave(),
  });
  window.addEventListener("error", (event) => plugin.onError(event), {
    signal,
  });
  window.addEventListener(
    "unhandledrejection",
    (event) => plugin.onRejection(event),
    { signal }
  );
  matomo.on("TrackerSetup", (tracker: Tracker) => plugin.setUp(tracker));
  matomo.on("MatomoInitialized", () => plugin.start());
};
