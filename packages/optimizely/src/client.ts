import { isCallable } from "@ownside/core/callable";
import { consentGate, pendingWork } from "@ownside/core/client";
import { replyText } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";

import { activate, observeAddress } from "./activation.js";
import { behaviorApi } from "./behavior-queries.js";
import { observeCampaigns } from "./campaigns.js";
import { observeClickEvents } from "./clicks.js";
import { beginActivation, runCommand } from "./commands.js";
import type { Command, CustomEventCommand } from "./commands.js";
import { readProject } from "./data.js";
import type { DataApi } from "./data.js";
import { readDirectives, setOptOut } from "./directives.js";
import { createEmitter, toError } from "./emitter.js";
import type { Handler, Listener, OptimizelyEvent } from "./emitter.js";
import { createLogger } from "./logger.js";
import { createObserver } from "./observe.js";
import type { Observer } from "./observe.js";
import { sendReports, startReport } from "./performance.js";
import { persistHtml } from "./persist-html.js";
import { createCatalog } from "./project.js";
import type { Plugin, Project } from "./project.js";
import { readPublished } from "./published.js";
import type { CodeHook, Published } from "./published.js";
import type { TrackerState } from "./records.js";
import { loadRelay } from "./relay.js";
import { retryPending, savePending } from "./requests.js";
import type { Area, Geography, Runtime } from "./runtime.js";
import { connectStorage } from "./shared-storage.js";
import { createState, visitorSnapshot } from "./state.js";
import type { StateApi } from "./state.js";
import { localData } from "./storage-keys.js";
import { createTracker, saveTracker } from "./tracker-state.js";
import { flushTracker } from "./tracker.js";
import { createUsage } from "./usage.js";
import { cookieNames, forgetCookie } from "./visitor-cookies.js";
import { saveArea } from "./visitor.js";

export interface EventEmitterApi {
  emit: (event: OptimizelyEvent) => void;
  off: (token: string) => void;
  /** The token that this returns removes the listener. */
  on: (listener: Listener) => string;
}
export interface UtilsApi extends Pick<
  Observer,
  "observeSelector" | "onUrlChange" | "poll" | "waitForElement" | "waitUntil"
> {
  persistHtml: (
    html: string,
    selector: string,
    placement?: string
  ) => () => void;
  Promise: PromiseConstructor;
}
/** What `get()` returns for each name. */
export interface Modules {
  behavior: ReturnType<typeof behaviorApi>;
  data: DataApi;
  event_emitter: EventEmitterApi;
  state: StateApi;
  utils: UtilsApi;
  visitor: Fields;
  visitor_id: { randomId: string | null };
}
/** Modules of the page itself start with `custom/`. */
export interface GetModule {
  <Name extends keyof Modules>(name: Name): Modules[Name] | undefined;
  (name: string): Modules[keyof Modules] | Fields | undefined;
}
export interface PublicApi {
  data: { note: string };
  get: GetModule;
  initialized?: boolean;
  push: (command: Command) => boolean;
  state: Record<string, never>;
}

export interface OptimizelyOptions {
  /**
   * Manual clients wait for the `activate` command. A downloaded snippet decides
   * by itself if this is not set. Bundled projects start automatically.
   */
  activation?: "automatic" | "manual";
  /**
   * Replace code that the downloaded project contains with a function of the
   * application. Items whose code has no function are left out.
   */
  code?: CodeHook | undefined;
  /** Nothing runs, and nothing is stored or sent, while this is false. */
  consent?: boolean;
  /** The visitor's place, which Optimizely loads from its own service. */
  geography?: Geography | (() => Promise<Geography>);
  /** Report timings and feature use to Optimizely. On unless this is false. */
  performance?: boolean;
  /** Code that ran inside the snippet before the first command. */
  plugins?: Plugin[];
  /** The published project, with its code replaced by functions. */
  project?: Project | undefined;
  /** Download the published project with this ID, if `project` is not set. */
  projectId?: string | undefined;
  /** Optimizely Data Platform segments of the visitor. They are not stored. */
  segments?: string[] | (() => Promise<string[]>) | undefined;
  /** Share visitor data between origins. This opens a page of Optimizely. */
  sharedStorage?: boolean;
  /** The address of the snippet, for the download and the performance report. */
  snippetUrl?: string | undefined;
}

/** The place where a page finds its queue and later the running client. */
export interface Mount {
  hide: () => void;
  queue: () => Command[];
  show: (api: PublicApi) => void;
}

const utilities = ({ observer, signal }: Runtime): UtilsApi => ({
  Promise,
  observeSelector: observer.observeSelector,
  onUrlChange: observer.onUrlChange,
  persistHtml: (html, selector, placement) =>
    persistHtml(signal, html, selector, placement),
  poll: observer.poll,
  waitForElement: observer.waitForElement,
  waitUntil: observer.waitUntil,
});
const createModules = (runtime: Runtime) => {
  const { events, visitor } = runtime;
  const readers = {
    behavior: () => behaviorApi(runtime),
    data: () => readProject(runtime),
    event_emitter: () => ({
      emit: (event) => events.emit(event),
      off: events.off,
      on: events.onPublic,
    }),
    state: () => createState(runtime),
    utils: () => utilities(runtime),
    visitor: () => visitorSnapshot(runtime),
    visitor_id: () => ({ randomId: visitor.id }),
  } satisfies { [Name in keyof Modules]: () => Modules[Name] };
  const isKnown = (name: string): name is keyof Modules =>
    Object.hasOwn(readers, name);
  return (name: string) => {
    const module = isKnown(name)
      ? readers[name]()
      : runtime.apiModules.get(name);
    if (module) {
      runtime.usage.call(`get.${name}`);
      runtime.save();
    } else {
      runtime.log.warn("No module has this name", name);
    }
    return module;
  };
};

/** Save changed parts of the state, once the first activation has ended. */
const createSaver = () => {
  let runtime: Runtime | undefined;
  const changed = new Set<Area>();
  let isWaiting = false;
  const write = (target: Runtime, area: Area) => {
    if (area === "tracker") {
      saveTracker(target);
    } else if (area !== "pending") {
      saveArea[area](target);
    } else if (!isWaiting) {
      isWaiting = true;
      queueMicrotask(() => {
        isWaiting = false;
        if (!target.signal.aborted) {
          savePending(target);
        }
      });
    }
  };
  return {
    activate(target: Runtime) {
      runtime = target;
    },
    save(area?: Area) {
      if (area) {
        changed.add(area);
      }
      if (!runtime || runtime.signal.aborted) {
        return;
      }
      const areas = [...changed];
      changed.clear();
      for (const item of areas) {
        write(runtime, item);
      }
    },
  };
};

/** The options of a client whose project is known. */
interface StartOptions extends OptimizelyOptions {
  isDownloaded: boolean;
  project: Project;
}

const createRuntime = (
  options: StartOptions,
  signal: AbortSignal,
  track: Runtime["track"]
): Runtime => {
  const log = createLogger();
  const usage = createUsage();
  const tracker: TrackerState = createTracker();
  const saver = createSaver();
  const runtime: Runtime = {
    actions: {},
    activation: { id: null, timestamp: null },
    apiModules: new Map(),
    behavior: {
      events: [],
      foreign: {},
      foreignQueues: {},
      last: undefined,
      loaded: false,
      queue: [],
    },
    buckets: { bandits: {}, campaigns: {}, variations: {} },
    catalog: createCatalog(options.project),
    clicks: [],
    cookies: { age: 15_552_000, domain: null, refresh: true },
    decisions: {},
    deferred: {
      postActivate: [],
      postViewsActivated: [],
      postVisitorProfileLoad: [],
      preActivate: [],
    },
    directives: { disabled: false, optOut: false, tracking: true },
    events: createEmitter(log, signal),
    exclusion: undefined,
    experiences: [],
    geography: Promise.withResolvers<Geography>(),
    globalTags: {},
    isDownloaded: options.isDownloaded,
    log,
    observer: createObserver(signal, usage),
    pageStates: {},
    pending: {},
    redirect: { campaignId: null, relay: null, tracked: false },
    save: saver.save,
    segments: undefined,
    session: { sessionId: null, timestamp: 0 },
    shared: {
      connection: null,
      disabled: false,
      isLoaded: false,
      origins: null,
    },
    signal,
    track,
    tracker,
    usage,
    visitor: { id: null, metadata: {}, pending: new Map(), profile: {} },
  };
  const token = runtime.events.on({
    filter: { name: "activated", type: "lifecycle" },
    handler() {
      saver.activate(runtime);
      runtime.events.off(token);
    },
  });
  return runtime;
};

const loadGeography = async (
  { geography, log }: Runtime,
  source: OptimizelyOptions["geography"]
) => {
  if (!source) {
    return;
  }
  try {
    geography.resolve(await (isCallable(source) ? source() : source));
  } catch (error) {
    log.warn("The location of the visitor is unknown", String(error));
  }
};
const loadSegments = async (
  { log }: Runtime,
  load: () => Promise<string[]>
) => {
  try {
    return await load();
  } catch (error) {
    log.warn("The segments of the visitor are unknown", String(error));
  }
};
const runProjectCode = (
  runtime: Runtime,
  api: PublicApi,
  { plugins = [], project }: StartOptions
) => {
  try {
    project.projectJS?.();
  } catch (error) {
    const failure = toError(error);
    failure.name = "ProjectJSError";
    runtime.events.fail(failure);
  }
  for (const plugin of [...(project.plugins ?? []), ...plugins]) {
    if (runtime.signal.aborted) {
      return;
    }
    try {
      plugin(api);
    } catch (error) {
      runtime.events.fail(toError(error));
    }
  }
};

const start = (runtime: Runtime, options: StartOptions, mount: Mount) => {
  const { directives, events, shared, signal, usage } = runtime;
  const { activation, performance: reports = true, snippetUrl } = options;
  startReport(runtime, snippetUrl);
  readDirectives(runtime);
  const queue = mount.queue();
  const later = queue
    .splice(0)
    .filter((command) => !runCommand(runtime, command, true));
  queue.push(...later);
  setOptOut(runtime, directives.optOut);
  if (directives.disabled || directives.optOut) {
    return;
  }
  void loadGeography(runtime, options.geography);
  if (signal.aborted) {
    return;
  }
  runtime.segments = isCallable(options.segments)
    ? loadSegments(runtime, options.segments)
    : options.segments;
  // Both functions belong to the page, which can end consent in them.
  if (signal.aborted) {
    return;
  }
  if (reports) {
    sendReports(runtime);
  }
  // oxlint-disable-next-line sort-keys -- Pages see the members in this order.
  const api: PublicApi = {
    push: (command) => !runtime.signal.aborted && runCommand(runtime, command),
    // SAFETY: Each name returns the module that Modules lists for it.
    get: createModules(runtime) as GetModule,
    data: { note: "Obsolete, use optimizely.get('data') instead" },
    state: {},
  };
  runProjectCode(runtime, api, options);
  if (signal.aborted) {
    return;
  }
  loadRelay(runtime);
  observeCampaigns(runtime);
  observeClickEvents(runtime);
  observeAddress(runtime);
  // What is left when consent ends waits for the next grant.
  while (queue.length && !signal.aborted) {
    for (const command of queue.splice(0, 1)) {
      api.push(command);
    }
  }
  if (signal.aborted) {
    return;
  }
  mount.show(api);
  retryPending(runtime);
  events.on({
    filter: { name: "activate", type: "lifecycle" },
    handler() {
      void activate(runtime);
    },
  });
  api.initialized = true;
  events.lifecycle("initialized");
  if (directives.disabled || signal.aborted) {
    return;
  }
  let isReady = false;
  const ready = () => {
    // A late answer of the storage page reports the same moment again.
    if (isReady || runtime.signal.aborted) {
      return;
    }
    isReady = true;
    if (activation !== "manual") {
      beginActivation(runtime);
      runtime.save();
    } else if (!shared.disabled) {
      // The original fails to report this after `disableCrossOrigin`.
      usage.report["activateDfd"] = true;
    }
  };
  if (options.sharedStorage && !shared.disabled) {
    void connectStorage(runtime, ready);
  } else {
    ready();
  }
  return api;
};

/** Remove what the client stored about the visitor on this origin. */
const forget = () => {
  forgetCookie(cookieNames.visitor);
  forgetCookie(cookieNames.session);
  forgetCookie(cookieNames.sessionState);
  forgetCookie(cookieNames.redirect);
  for (const key of localData.keys()) {
    localData.remove(key);
  }
};

const warn = (message: string) => console.warn(`[OPTIMIZELY] ${message}`);
/** Published snippets are far smaller. A longer answer is not one. */
const longestSnippet = 20_000_000;
/** Download the published snippet as text and read the project in it. */
const loadProject = async (
  { code, projectId = "" }: OptimizelyOptions,
  address: string,
  signal: AbortSignal
): Promise<Published | undefined> => {
  const problem = `Project ${projectId} could not be read from ${address}`;
  try {
    const response = await fetch(address, { credentials: "omit", signal });
    const text = response.ok
      ? ((await replyText(response, longestSnippet, signal)) ?? "")
      : "";
    if (signal.aborted) {
      return;
    }
    const published = readPublished(text, code, ({ id, member }) =>
      warn(
        `Project ${projectId} contains code in ${id ? `${member} of ${id}` : member} that has no function, so what needs it is left out`
      )
    );
    if (!published) {
      warn(problem);
    }
    if (published?.allowsForce) {
      warn(
        `Project ${projectId} allows optimizely_x in the address, which this client ignores`
      );
    }
    return published;
  } catch (error) {
    if (!signal.aborted) {
      warn(`${problem}: ${String(error)}`);
    }
    return undefined;
  }
};

const isEvent = (command: Command) =>
  Array.isArray(command)
    ? command[0] === "trackEvent"
    : command instanceof Object && command.type === "event";

export const createClient = (options: OptimizelyOptions, mount: Mount) => {
  const work = pendingWork();
  let runtime: Runtime | undefined;
  let api: PublicApi | undefined;
  let isDenied = options.consent === false;
  let { activation, project } = options;
  let retry: (() => void) | undefined;
  const isDownloaded = !project;
  const { projectId } = options;
  const snippetUrl =
    options.snippetUrl ??
    (project || !projectId
      ? undefined
      : `https://cdn.optimizely.com/js/${encodeURIComponent(projectId)}.js`);
  const begin = (
    known: Project,
    signal: AbortSignal,
    track: Runtime["track"]
  ) => {
    const ready = {
      ...options,
      ...(activation ? { activation } : undefined),
      isDownloaded,
      project: known,
      snippetUrl,
    };
    runtime = createRuntime(ready, signal, track);
    const started = start(runtime, ready, mount);
    // A plugin or listener can end consent before the start is complete.
    if (!signal.aborted) {
      api = started;
    }
  };
  const download = async (
    address: string,
    signal: AbortSignal,
    track: Runtime["track"]
  ) => {
    const loaded = await loadProject(options, address, signal);
    if (loaded) {
      ({ project } = loaded);
      activation ??= loaded.isManual ? "manual" : "automatic";
      // The `code` option can end consent. The next grant uses the project.
      if (!signal.aborted) {
        begin(loaded.project, signal, track);
      }
    } else if (!signal.aborted) {
      retry = () => track(download(address, signal, track));
    }
  };
  const gate = consentGate((signal) => {
    const ended = Promise.withResolvers<null>();
    signal.addEventListener("abort", () => ended.resolve(null));
    const track: Runtime["track"] = (task) => {
      const settle = async () => {
        await Promise.race([task, ended.promise]);
      };
      void work.track(settle());
    };
    if (isDenied) {
      const queue = mount.queue();
      const kept = queue.splice(0).filter((command) => !isEvent(command));
      queue.push(...kept);
      isDenied = false;
    }
    if (project) {
      begin(project, signal, track);
    } else if (snippetUrl) {
      track(download(snippetUrl, signal, track));
    } else {
      warn("Set either project or projectId");
    }
  });
  const stop = () => {
    runtime = undefined;
    api = undefined;
    retry = undefined;
    mount.hide();
  };
  const push = (command: Command) => {
    if (api) {
      return api.push(command);
    }
    mount.queue().push(command);
    return true;
  };
  const get: GetModule = (name: string) => api?.get(name);
  const client = {
    /** Decide the campaigns of this page, or decide them again. */
    activate: () => push({ type: "activate" }),
    /** Set visitor attributes, by the API name of each attribute. */
    attributes: (attributes: Fields) => push({ attributes, type: "user" }),
    consent(granted: boolean) {
      if (granted) {
        const again = retry;
        retry = undefined;
        again?.();
        gate.consent(true);
        return;
      }
      isDenied = true;
      if (gate.active) {
        gate.consent(false);
        stop();
      }
      forget();
    },
    dispose() {
      gate.dispose();
      stop();
    },
    /** Send what waits now and wait for the requests that have started. */
    async flush() {
      if (runtime) {
        flushTracker(runtime);
      }
      await work.settled();
    },
    /** Read a module, such as `state`. Undefined while the client is off. */
    get,
    /** Keep events back until `send()`. */
    hold: () => push({ type: "holdEvents" }),
    /** Listen to an event of the client. The returned function stops it. */
    on(filter: { name?: string; type: string }, handler: Handler) {
      const token = crypto.randomUUID();
      push({ filter, handler, token, type: "addListener" });
      return () => push({ token, type: "removeListener" });
    },
    /** Opt this browser out from the next page on, or back in. */
    optOut: (isOptOut = true) => push({ isOptOut, type: "optOut" }),
    /** Activate or leave a page that the project calls by this name. */
    page: (
      pageName: string,
      state: { isActive?: boolean; tags?: Fields } = {}
    ) => push({ ...state, pageName, type: "page" }),
    push,
    /** Send the events that `hold()` kept back. */
    send: () => push({ type: "sendEvents" }),
    /** Add tags to every event from now on. */
    tags: (tags: Fields) => push({ tags, type: "tags" }),
    track: (
      eventName: string,
      details: Pick<CustomEventCommand, "properties" | "tags"> = {}
    ) => push({ ...details, eventName, type: "event" }),
  };
  // Without consent at the start the answer is only missing, so nothing is deleted.
  if (!isDenied) {
    gate.consent(true);
  }
  return client;
};
export type OptimizelyClient = ReturnType<typeof createClient>;
