import { isCallable } from "@ownside/core/callable";
import { exposeGlobal } from "@ownside/core/client";

import {
  audienceManagerVersion,
  createAudienceInstance,
  createAudienceManager,
} from "./audience-manager.js";
import type {
  AudienceInstance,
  AudienceManager,
  AudienceManagerConfig,
} from "./audience-manager.js";
import { createIntegrate } from "./integrate.js";
import { Categories } from "./opt-in.js";
import { ensureGlobal } from "./page.js";
import type { AdobeHost, Page } from "./page.js";
import type { ModuleFactory, Tracker } from "./tracker-types.js";
import { createTracker, trackerFor } from "./tracker.js";
import { visitorFor } from "./visitor-instance.js";
import { visitorVersion } from "./visitor-store.js";
import { AuthState, globalOptOut } from "./visitor-types.js";
import type { Visitor, VisitorConfig } from "./visitor-types.js";

/** `s_gi()` and `new AppMeasurement()` take report suites, separated by commas. */
export type TrackerFactory = (reportSuites: string) => Tracker;
export interface TrackerClass extends TrackerFactory {
  new (reportSuites: string): Tracker;
  getInstance: TrackerFactory;
}
export type VisitorClass = ((
  organization: string,
  config?: VisitorConfig
) => Visitor) & {
  AuthState: typeof AuthState;
  getInstance: (organization: string, config?: VisitorConfig) => Visitor;
  OptOut: { GLOBAL: string };
  version: string;
};
/** Partner connections of Audience Manager, by partner and container. */
export interface AudienceClass {
  create: (config: AudienceManagerConfig) => AudienceInstance;
  dils: Record<string, AudienceInstance>;
  getDil: (partner: string, container?: number) => AudienceInstance | Error;
  version: string;
}
interface QueuedTracker {
  oun: string;
  tagContainerName?: string;
  un: string;
}
interface LibraryHost extends AdobeHost {
  AppMeasurement?: TrackerClass;
  DIL?: AudienceClass;
  s_gi?: TrackerFactory;
  s_giq?: QueuedTracker[] | 0;
  Visitor?: VisitorClass;
}

/** `new AppMeasurement()` always gives a new tracker, unlike `s_gi()`. */
const trackerClass = (create: TrackerFactory, getInstance: TrackerFactory) => {
  const AppMeasurement = function AppMeasurement(reportSuites: string) {
    return create(reportSuites);
  };
  // SAFETY: A function that returns an object also works with `new`.
  return Object.assign(AppMeasurement, { getInstance }) as TrackerClass;
};

/** The parts of Adobe's hosted files, and the globals that they add. */
export const createLibrary = (page: Page) => {
  const { undo } = page;
  // SAFETY: Every added member is optional.
  const host = page.host as LibraryHost;
  if (host.s_objectID === undefined) {
    // Trackers and click handlers set it from here on.
    undo(() => {
      delete host.s_objectID;
    });
  }
  const visitorOf = (organization: string, config?: VisitorConfig) =>
    visitorFor(page, organization, config);
  let audienceModule: AudienceManager | undefined;
  const factories = new Map<string, ModuleFactory>([
    [
      "AudienceManagement",
      (tracker) => {
        audienceModule ??= createAudienceManager(page, tracker, visitorOf);
        return audienceModule;
      },
    ],
    ["Integrate", (tracker) => createIntegrate(page, tracker)],
  ]);
  const create = (reportSuites: string) =>
    createTracker(page, reportSuites, factories);
  const trackerOf = (reportSuites: string) =>
    trackerFor(page, reportSuites, create);

  const exposed = new Set<string>();
  const expose = (name: string, task: () => void) => {
    if (!exposed.has(name)) {
      exposed.add(name);
      task();
    }
  };
  return {
    exposeAudience: () =>
      expose("DIL", () => {
        const dils: AudienceClass["dils"] = {};
        const audience: AudienceClass = {
          create(config) {
            const instance = createAudienceInstance(page, config, visitorOf);
            dils[`${config.partner}$${config.containerNSID ?? 0}`] ??= instance;
            return instance;
          },
          dils,
          getDil: (partner, container = 0) =>
            dils[`${partner}$${container}`] ??
            new Error(
              `The DIL instance with partner = ${partner} and containerNSID = ${container} was not found`
            ),
          version: audienceManagerVersion,
        };
        undo(exposeGlobal(host, "DIL", audience));
      }),
    exposeMeasurement: () =>
      expose("AppMeasurement", () => {
        const measurement = trackerClass(create, trackerOf);
        undo(exposeGlobal(host, "AppMeasurement", measurement));
        undo(exposeGlobal(host, "s_gi", trackerOf));
        host.s_objectID ||= 0;
        const queue = host.s_giq || [];
        undo(exposeGlobal(host, "s_giq", 0));
        for (const { oun, tagContainerName, un } of queue) {
          const tracker = trackerOf(oun);
          tracker.setAccount(un);
          tracker.setTagContainer(tagContainerName ?? "");
        }
      }),
    exposeVisitor: () =>
      expose("Visitor", () => {
        const visitor: VisitorClass = Object.assign(
          (organization: string, config?: VisitorConfig) =>
            visitorOf(organization, config),
          {
            AuthState,
            OptOut: { GLOBAL: globalOptOut },
            getInstance: visitorOf,
            version: visitorVersion,
          }
        );
        undo(exposeGlobal(host, "Visitor", visitor));
        const adobe = ensureGlobal(page, host, "adobe", {});
        adobe.OptInCategories = Categories;
        undo(() => {
          delete adobe.OptInCategories;
        });
      }),
    /** The page can bring its own copy of the library. */
    hasMeasurement: () => isCallable(host.s_gi),
    trackerOf,
    visitorOf,
  };
};
export type AdobeLibrary = ReturnType<typeof createLibrary>;
