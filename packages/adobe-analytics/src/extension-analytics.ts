import {
  isAmount,
  isProcedure,
  isWord,
  itemList,
  itemsOf,
  memberOf,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { AdobeLibrary } from "./library.js";
import { linkText } from "./link-text.js";
import { namedMembers } from "./page.js";
import { readSatelliteCookie } from "./satellite-cookie.js";
import type { BuiltIn, ModuleRun } from "./satellite-types.js";
import type { ExtensionFactory } from "./satellite.js";
import { applyTrackerSettings } from "./tracker-settings.js";
import type { Tracker } from "./tracker-types.js";
import type { Visitor } from "./visitor-types.js";

const attempts = 40;
const interval = 250;
const thirdOfDay = 8;

/** The letters that Adobe adds to requests for the build date of the library. */
export const buildMark = (date: Date) => {
  const month =
    date.getUTCMonth() + 1 + Math.floor(date.getUTCHours() / thirdOfDay) * 12;
  const parts = [
    date.getUTCFullYear() - 2010,
    Number.parseInt(month.toString(36).slice(-1), 36),
    date.getUTCDate(),
  ];
  return `L${parts.map((part) => part.toString(36)).join("")}`.toUpperCase();
};
const isLink = (value: Item): value is Element =>
  value instanceof Element && value.nodeName.toLowerCase() === "a";
const isTracker = (value: Item): value is Tracker =>
  Object(value) === value &&
  isProcedure(memberOf(value, "t")) &&
  isProcedure(memberOf(value, "tl"));

const isVisitor = (value: Item): value is Visitor =>
  memberOf(value, "_c") === "Visitor";

type Setup = (tracker: Tracker) => void;
type RuleSetup = (event: Items, tracker: Tracker) => void;

/** The Adobe Analytics extension: one tracker, its variables and its requests. */
export const createAnalyticsExtension =
  (library: AdobeLibrary): ExtensionFactory =>
  ({ company, onScript, page, turbineFor }) => {
    const turbine = turbineFor("adobe-analytics");
    const { logger } = turbine;
    const { host, later, signal } = page;
    const settings = turbine.getExtensionSettings();
    const code = itemsOf(settings.libraryCode);
    const augmenters: ((tracker: Tracker) => Item)[] = [];
    const globals = namedMembers(host);

    const reportSuites = () => {
      const accounts = itemsOf(code.accounts);
      const own = accounts[turbine.environment.stage];
      return itemList(own || accounts.production)
        .map(String)
        .join(",");
    };
    const audience = itemsOf(
      itemsOf(itemsOf(settings.moduleProperties).audienceManager).config
    );
    const usesAudience = Object.keys(audience).length > 0 && company.orgId;

    const waitFor = (name: string) => {
      const { promise, reject, resolve } = Promise.withResolvers<Tracker>();
      let left = attempts;
      const look = () => {
        // SAFETY: The page decides what the name holds. The check below tests it.
        const found = globals[name] as Item;
        if (isTracker(found)) {
          resolve(found);
        } else if (left) {
          left -= 1;
          later(interval, look);
        } else {
          reject(
            new Error(`Bailing out. Cannot find the variable name: "${name}"].`)
          );
        }
      };
      look();
      return promise;
    };
    const named = (name: string) => {
      // SAFETY: The page decides what the name holds. The check below tests it.
      const found = globals[name] as Item;
      if (!isTracker(found)) {
        throw new Error(`Cannot find the global variable name: "${name}".`);
      }
      return found;
    };
    const withReportSuites = (tracker: Tracker) => {
      if (code.accounts) {
        tracker.sa(reportSuites());
      }
      return tracker;
    };
    const load = async () => {
      const { type } = code;
      const name = wordOf(code.trackerVariableName);
      if (type === "managed") {
        library.exposeMeasurement();
        const tracker = library.trackerOf(reportSuites());
        if (code.scopeTrackerGlobally) {
          host.s = tracker;
          page.undo(() => {
            if (host.s === tracker) {
              delete host.s;
            }
          });
        }
        return tracker;
      }
      if (type === "preinstalled") {
        return withReportSuites(await waitFor(name));
      }
      if (type !== "custom" && type !== "remote") {
        throw new Error("Cannot load library. Type not supported.");
      }
      library.exposeMeasurement();
      const secure = host.location.protocol === "https:";
      const src =
        type === "custom" ? code.source : code[secure ? "httpsUrl" : "httpUrl"];
      if (isProcedure(src)) {
        src();
      } else {
        await onScript({ attributes: {}, code: "", src: wordOf(src) });
      }
      return withReportSuites(named(name));
    };
    const setUp = (tracker: Tracker) => {
      const { loadPhase, source } = itemsOf(settings.customSetup);
      // SAFETY: The custom setup of the extension takes the tracker.
      const run = isProcedure(source) ? (source as Setup) : undefined;
      const early = loadPhase === "beforeSettings";
      if (early) {
        run?.call(host, tracker);
      }
      applyTrackerSettings(tracker, settings.trackerProperties);
      if (!early) {
        run?.call(host, tracker);
      }
    };
    const mark = (tracker: Tracker) => {
      const built = new Date(turbine.buildInfo.turbineBuildDate ?? "");
      if (!isAmount(built.getTime())) {
        return;
      }
      const text = buildMark(built);
      if (tracker.tagContainerMarker !== undefined) {
        tracker.tagContainerMarker = text;
      } else if (!tracker.version.endsWith(`-${text}`)) {
        tracker.version += `-${text}`;
      }
    };
    const start = async () => {
      const cookie = settings.trackingCookieName;
      if (cookie && isWord(cookie) && readSatelliteCookie(cookie) !== "true") {
        throw new Error("EU compliance was not acknowledged by the user.");
      }
      const tracker = await load();
      await Promise.all(
        augmenters.map((augment) => {
          try {
            return augment(tracker);
          } catch (error) {
            globalThis.reportError?.(error);
            return null;
          }
        })
      );
      const visitor = turbine.getSharedModule("adobe-mcid", "mcid-instance");
      if (isVisitor(visitor)) {
        tracker.visitor = visitor;
      }
      mark(tracker);
      setUp(tracker);
      if (usesAudience) {
        library.exposeAudience();
        tracker.loadModule("AudienceManagement");
        tracker.AudienceManagement?.setup({
          ...audience,
          partner: wordOf(audience.partner),
          visitorService: { namespace: company.orgId ?? "" },
        });
      }
      return signal.aborted ? undefined : tracker;
    };
    const begin = async () => {
      try {
        return { tracker: await start() };
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
        };
      }
    };
    // Extensions that add an augmenter start before the first request is sent.
    const started = begin();
    const getTracker = async () => {
      const { error, tracker } = await started;
      if (error !== undefined) {
        throw new Error(error);
      }
      return tracker;
    };
    const act =
      (
        message: string,
        run: (tracker: Tracker, settings: Items, event: Items) => void
      ): ModuleRun =>
      async (given, event) => {
        const { error, tracker } = await started;
        if (tracker && !signal.aborted) {
          run(tracker, given, event);
        } else if (error !== undefined) {
          logger.error(`${message}: ${error}`);
        }
      };

    const modules = new Map<string, BuiltIn>([
      [
        "clearVariables",
        {
          displayName: "Clear Variables",
          name: "clear-variables",
          run: act("Cannot clear variables", (tracker) => tracker.clearVars()),
        },
      ],
      [
        "sendBeacon",
        {
          displayName: "Send Beacon",
          name: "send-beacon",
          run: act("Cannot send beacon", (tracker, given, { element }) => {
            if (given.type === "page") {
              tracker.t();
              return;
            }
            const link = isLink(element) ? element : undefined;
            tracker.tl(
              link ?? "true",
              wordOf(given.linkType) || "o",
              wordOf(given.linkName) || (link ? linkText(link) : "link clicked")
            );
          }),
        },
      ],
      [
        "setVariables",
        {
          displayName: "Set Variables",
          name: "set-variables",
          run: act("Cannot set variables", (tracker, given, event) => {
            applyTrackerSettings(tracker, given.trackerProperties);
            const { source } = itemsOf(given.customSetup);
            if (isProcedure(source)) {
              // SAFETY: The custom code of a rule takes the event and the tracker.
              (source as RuleSetup).call(event.element, event, tracker);
            }
          }),
        },
      ],
    ]);
    return {
      displayName: "Adobe Analytics",
      shared: {
        "augment-tracker": (augment: (tracker: Tracker) => Item) => {
          augmenters.push(augment);
        },
        "get-tracker": getTracker,
      },
      use: (path) => modules.get(path.replaceAll(/^.*\/|\.js$/gu, "")),
    };
  };
