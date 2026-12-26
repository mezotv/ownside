import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { idCookieOf } from "./audience-manager.js";
import type { AudienceManagerConfig } from "./audience-manager.js";
import { forgetVisitor } from "./cleanup.js";
import { createCore } from "./core.js";
import type { DataLayer } from "./data-layer.js";
import { createAnalyticsExtension } from "./extension-analytics.js";
import { createDataLayerExtension } from "./extension-data-layer.js";
import { createIdentityExtension } from "./extension-identity.js";
import { createWebSdkExtension } from "./extension-web-sdk.js";
import type { WebSdkFactory } from "./extension-web-sdk.js";
import { itemList, itemsOf, memberAt, wordOf } from "./items.js";
import type { Item, Procedure } from "./items.js";
import { createLibrary } from "./library.js";
import type { AdobeLibrary } from "./library.js";
import type { OptIn } from "./opt-in.js";
import { createPage, pageWork } from "./page.js";
import type { AdobeHost, Page } from "./page.js";
import { fetchProperty, prepareProperty } from "./published.js";
import type { Container, Satellite } from "./satellite-types.js";
import { createSatellite } from "./satellite.js";
import type { ExtensionFactory, ScriptHook } from "./satellite.js";
import { queueNameOf } from "./tracker-delivery.js";
import type { Overrides, Tracker } from "./tracker-types.js";
import type { Visitor, VisitorConfig } from "./visitor-types.js";

export type {
  AudienceInstance,
  AudienceManagerConfig,
} from "./audience-manager.js";
export type {
  DataLayer,
  DataLayerListener,
  DataLayerOptions,
} from "./data-layer.js";
export type { WebSdkCommand, WebSdkFactory } from "./extension-web-sdk.js";
export type { Item, Items, Procedure } from "./items.js";
export type { AudienceClass, TrackerClass, VisitorClass } from "./library.js";
export type { ConsentData, OptIn, Permissions } from "./opt-in.js";
export type * from "./satellite-types.js";
export type {
  BuiltInExtension,
  ExtensionFactory,
  SatelliteContext,
  ScriptHook,
  ScriptRequest,
} from "./satellite.js";
export type { Overrides, Tracker, TrackerModule } from "./tracker-types.js";
export type {
  CustomerId,
  CustomerInput,
  Visitor,
  VisitorConfig,
} from "./visitor-types.js";

export interface AdobeAnalyticsOptions {
  /** Audience Manager settings. Requests then forward their answers to it. */
  audienceManager?: AudienceManagerConfig;
  consent?: boolean;
  /** The Experience Cloud organization. Turns on the visitor ID service. */
  organizationId?: string;
  /** Report suite IDs, separated by commas. */
  reportSuites: string;
  /** Variables and settings of the tracker, such as `trackingServer`. */
  variables?: Overrides;
  visitor?: VisitorConfig;
}
export interface AdobeLink {
  /** The clicked link. Its address goes with the request. */
  element?: Element;
  name?: string;
  type?: "custom" | "download" | "exit";
  variables?: Overrides;
}
export interface AdobeAnalyticsClient {
  /** Clear eVars, props, events and other variables. */
  clearVariables: () => void;
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  /** Change variables for every later request. */
  setVariables: (variables: Overrides) => void;
  /** The AppMeasurement object, while consent is granted. */
  readonly tracker: Tracker | undefined;
  /** Send a link request. */
  trackLink: (link?: AdobeLink) => void;
  /** Send a page view. Variables given here apply to this request only. */
  trackPageView: (variables?: Overrides) => void;
  /** The visitor ID service, while consent is granted. */
  readonly visitor: Visitor | undefined;
}

const linkTypes = { custom: "o", download: "d", exit: "e" } as const;

/** Send Adobe Analytics requests without a global or a Tags property. */
export const createAdobeAnalytics = ({
  audienceManager,
  consent = true,
  organizationId,
  reportSuites,
  variables = {},
  visitor: visitorConfig,
}: AdobeAnalyticsOptions): AdobeAnalyticsClient => {
  const work = pageWork();
  // An earlier page may have stored it, so a refusal must know it before any grant.
  const idCookie = audienceManager && idCookieOf(audienceManager);
  if (idCookie) {
    work.names.add(idCookie);
  }
  const kept: Overrides = { ...variables };
  const rememberQueue = () => {
    if (kept.storageFilename) {
      work.names.add(queueNameOf(kept, reportSuites));
    }
  };
  rememberQueue();
  let tracker: Tracker | undefined;
  let visitor: Visitor | undefined;
  const gate = consentGate((signal) => {
    const page = createPage(window, signal, work);
    const library = createLibrary(page);
    if (organizationId) {
      visitor = library.visitorOf(organizationId, visitorConfig);
    }
    tracker = library.trackerOf(reportSuites);
    if (visitor) {
      tracker.visitor = visitor;
    }
    Object.assign(tracker, kept);
    if (audienceManager) {
      tracker.loadModule("AudienceManagement");
      tracker.AudienceManagement?.setup(audienceManager);
    }
    page.undo(() => {
      tracker = undefined;
      visitor = undefined;
    });
  });
  if (consent) {
    gate.consent(true);
  }
  return {
    clearVariables() {
      tracker?.clearVars();
    },
    consent(granted) {
      gate.consent(granted);
      if (!granted) {
        forgetVisitor(window, work.names);
      }
    },
    dispose: gate.dispose,
    flush: work.settled,
    setVariables(next) {
      Object.assign(kept, next);
      rememberQueue();
      if (tracker) {
        Object.assign(tracker, next);
      }
    },
    trackLink({ element, name, type = "custom", variables: given } = {}) {
      tracker?.trackLink(element ?? true, linkTypes[type], name, given);
    },
    trackPageView(given) {
      tracker?.track(given);
    },
    get tracker() {
      return tracker;
    },
    get visitor() {
      return visitor;
    },
  };
};

export interface InstallAdobeAnalyticsOptions {
  /** The first part of the embed address. */
  companyId?: string;
  consent?: boolean;
  /**
   * The Tags property: its extensions, data elements and rules. Without it, the
   * package reads the property from the embed address.
   */
  container?: Container;
  /** The part of the embed address between `launch-` and `.min.js`. */
  environmentId?: string;
  /** Extensions of your own, by the name that the container uses. */
  extensions?: Record<string, ExtensionFactory>;
  /**
   * Custom code for a property that comes from the embed address. The names say where
   * the property holds the code, such as `rules.RL1.actions.0.settings.source`.
   */
  functions?: Record<string, Procedure>;
  /** Receives scripts that rules want to run. Nothing runs without it. */
  onScript?: ScriptHook;
  /** The second part of the embed address. */
  propertyId?: string;
  /** The whole embed address, instead of its three parts. */
  scriptUrl?: string;
  /** Create `window.adobeDataLayer` when the page has none. */
  seedAdobeDataLayer?: boolean;
  /** Creates instances for the Web SDK extension. */
  webSdk?: WebSdkFactory;
}
export interface InstalledAdobeAnalytics {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  /** The permissions of the visitor ID service. */
  readonly optIn: OptIn | undefined;
  readonly satellite: Satellite | undefined;
  /** Run the rules that listen for a direct call. */
  track: (identifier: string, detail?: Item) => void;
}

const embedAddress = ({
  companyId,
  environmentId,
  propertyId,
  scriptUrl,
}: InstallAdobeAnalyticsOptions) =>
  scriptUrl ??
  (companyId && propertyId && environmentId
    ? `https://assets.adobedtm.com/${companyId}/${propertyId}/launch-${environmentId}.min.js`
    : undefined);
/** Direct calls that wait for the property. */
const mostWaiting = 100;
const builtInNames = [
  "core",
  "gcoe-adobe-client-data-layer",
  "adobe-mcid",
  "adobe-analytics",
  "adobe-alloy",
];
const builtInExtensions = (library: AdobeLibrary, webSdk?: WebSdkFactory) =>
  // The ID service and the data layer start before the extensions that use them.
  new Map<string, ExtensionFactory>([
    ["core", createCore],
    ["gcoe-adobe-client-data-layer", createDataLayerExtension],
    ["adobe-mcid", createIdentityExtension(library)],
    ["adobe-analytics", createAnalyticsExtension(library)],
    ["adobe-alloy", createWebSdkExtension(webSdk)],
  ]);

/** The Audience Manager cookie and offline queues that the Analytics extension names. */
const namesIn = ({ extensions }: Container) => {
  const settings = extensions?.["adobe-analytics"]?.settings;
  const cookie = wordOf(
    memberAt(
      settings,
      "moduleProperties.audienceManager.config.uuidCookie.name"
    )
  );
  const { storageFilename, visitorNamespace } = itemsOf(
    memberAt(settings, "trackerProperties")
  );
  const file = wordOf(storageFilename);
  // Every stage has its own report suites.
  const accounts = Object.values(
    itemsOf(memberAt(settings, "libraryCode.accounts"))
  ).map((suites) => itemList(suites).map(String).join(","));
  const queues = accounts.map((account) =>
    queueNameOf(
      {
        storageFilename: file,
        visitorNamespace: wordOf(visitorNamespace) || undefined,
      },
      account
    )
  );
  return [...(cookie ? [cookie] : []), ...(file ? queues : [])];
};

const ignoreScript = () => {
  // Code from the container only runs when the application asks for it.
};

const start = (
  page: Page,
  options: InstallAdobeAnalyticsOptions,
  container: Container
) => {
  const library = createLibrary(page);
  const { extensions = {}, onScript = ignoreScript, webSdk } = options;
  return createSatellite(page, {
    container,
    extensions: new Map([
      ...builtInExtensions(library, webSdk),
      ...Object.entries(extensions),
    ]),
    onScript,
    source: embedAddress(options),
  });
};

const mostNamed = 20;
const listed = (names: string[]) => {
  const more = names.length - mostNamed;
  const text = names.slice(0, mostNamed).join(", ");
  return more > 0 ? `${text} and ${more} more` : text;
};
const warn = (text: string) => console.warn(`[adobe-analytics] ${text}`);
/** Read the property behind the embed address, and say what it cannot do. */
const download = async (
  address: string,
  signal: AbortSignal,
  {
    extensions = {},
    functions = {},
    onScript = ignoreScript,
    webSdk,
  }: InstallAdobeAnalyticsOptions
) => {
  const property = await fetchProperty(address, signal);
  const { absent, missing, unknown } = prepareProperty(property, {
    functions,
    known: new Set([...builtInNames, ...Object.keys(extensions)]),
    onScript,
  });
  if (missing.length) {
    warn(
      `The property holds custom code, which this package does not run. Pass it as \`functions\`: ${listed(missing)}.`
    );
  }
  if (absent.length) {
    warn(
      `The property uses extensions that are not built in. Pass them as \`extensions\`: ${listed(absent)}.`
    );
  }
  if (unknown.length) {
    warn(
      `The property has no place for these \`functions\`: ${listed(unknown)}.`
    );
  }
  if (property.container.extensions?.["adobe-alloy"] && !webSdk) {
    warn(
      "The property uses the Web SDK extension. Pass `webSdk` to give it a Web SDK."
    );
  }
  return property.container;
};

const install = (
  options: InstallAdobeAnalyticsOptions,
  view: Window
): InstalledAdobeAnalytics => {
  // SAFETY: Every added member is optional.
  const host = view as AdobeHost;
  const work = pageWork();
  const rememberNames = (container: Container) => {
    for (const name of namesIn(container)) {
      work.names.add(name);
    }
  };
  if (options.container) {
    rememberNames(options.container);
  }
  const layer: DataLayer = [];
  const address = embedAddress(options);
  let satellite: Satellite | undefined;
  let waiting: { detail?: Item; identifier: string }[] | undefined;
  const removeLayer =
    options.seedAdobeDataLayer === false || host.adobeDataLayer
      ? undefined
      : exposeGlobal(host, "adobeDataLayer", layer);
  const run = (page: Page, container: Container) => {
    // A second library on the same page stays quiet, as the original does.
    if (host.__satelliteLoaded) {
      return;
    }
    satellite = start(page, options, container);
    page.undo(() => {
      satellite = undefined;
    });
  };
  const load = async (page: Page, source: string) => {
    waiting = [];
    page.undo(() => {
      waiting = undefined;
    });
    try {
      const container = await download(source, page.signal, options);
      if (page.signal.aborted) {
        return;
      }
      rememberNames(container);
      run(page, container);
      for (const { detail, identifier } of waiting?.splice(0) ?? []) {
        satellite?.track?.(identifier, detail);
      }
    } catch (error) {
      if (!page.signal.aborted) {
        const reason = error instanceof Error ? error.message : String(error);
        warn(`Could not read the property from ${source}: ${reason}.`);
      }
    } finally {
      if (!page.signal.aborted) {
        waiting = undefined;
      }
    }
  };
  const gate = consentGate((signal) => {
    const page = createPage(host, signal, work);
    if (options.container) {
      run(page, options.container);
    } else if (address) {
      page.track(load(page, address));
    } else {
      const library = createLibrary(page);
      library.exposeVisitor();
      library.exposeAudience();
      library.exposeMeasurement();
    }
  });
  if (options.consent ?? true) {
    gate.consent(true);
  }
  return {
    consent(granted) {
      gate.consent(granted);
      if (!granted) {
        forgetVisitor(host, work.names);
      }
    },
    dispose() {
      gate.dispose();
      removeLayer?.();
    },
    flush: work.settled,
    get optIn() {
      return host.adobe?.optIn;
    },
    get satellite() {
      return satellite;
    },
    track(identifier, detail) {
      if (satellite) {
        satellite.track?.(identifier, detail);
      } else if (waiting && waiting.length < mostWaiting) {
        waiting.push({ detail, identifier });
      }
    },
  };
};

const registry = installations<Window, InstalledAdobeAnalytics>();
/** Run a Tags property, or offer `s_gi`, `AppMeasurement` and `Visitor` to a page. */
export const installAdobeAnalytics = (
  options: InstallAdobeAnalyticsOptions = {},
  host: Window = window
) => installOnce(registry, host, () => install(options, host));
