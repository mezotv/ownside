import { later } from "@ownside/core/client";
import { fieldsOf, isNumber, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createAffinity } from "./affinity.js";
import { createAudiences } from "./audiences.js";
import { createCampaigns } from "./campaigns.js";
import { createChoices } from "./choices.js";
import { runCommand } from "./commands.js";
import type { QueuedCommand, Send } from "./commands.js";
import { createActiveConsent } from "./consent.js";
import { createContext } from "./context.js";
import type { ContextStore } from "./context.js";
import { createDecider, isPreviewSession } from "./decide.js";
import { referrerSource, rememberDevice } from "./detect.js";
import { createExperiments } from "./experiments.js";
import { createFindify } from "./findify.js";
import { createFrequency } from "./frequency.js";
import { createGenerated } from "./generated.js";
import { createGoogle } from "./google.js";
import { createHub } from "./hub.js";
import type { Hub } from "./hub.js";
import { createLegacyUnits } from "./legacy-units.js";
import { createLifecycle } from "./lifecycle.js";
import { createMasking } from "./masking.js";
import { startMuse } from "./muse.js";
import { createNotifications } from "./notification.js";
import { createOverlays } from "./overlay.js";
import { createPageTools } from "./page-tools.js";
import { createParameters } from "./parameters.js";
import { createPlacements } from "./placements.js";
import { createHandlers } from "./queue.js";
import { createRecommendationReports } from "./recommendation-reports.js";
import { createRecommendationRequests } from "./recommendation-requests.js";
import { createRecommendations } from "./recommendations.js";
import type { Recommendations } from "./recommendations.js";
import { registerElements } from "./registered-elements.js";
import { createRenderer } from "./render.js";
import { createReports } from "./reports.js";
import { createRules } from "./rules.js";
import type { Hooks, Runtime } from "./runtime.js";
import { createCounters, createSession } from "./session.js";
import { createShow } from "./show.js";
import type { Hosts, SiteData } from "./site.js";
import { rememberSource } from "./sources.js";
import { createState } from "./state.js";
import { createStorage } from "./storage.js";
import type { SiteStorage } from "./storage.js";
import { addCommonStyle } from "./styles.js";
import { createTriggers } from "./triggers.js";
import { createUnits } from "./units.js";
import { queryValue } from "./urls.js";
import { userObjects } from "./user-objects.js";
import { createVisitorData } from "./visitor-data.js";

const contextTimeout = 3000;
const refreshDelay = 1000;
const longestRefresh = 2000;

export interface TagSettings {
  data: SiteData;
  hooks: Hooks;
  hosts: Hosts;
  nonce?: string | undefined;
  optInKey?: string | undefined;
  section: number;
  /** `window.DY`, or an object of the client's own. */
  state: Fields;
}

/** Commands wait here until the server has answered, and then run in order. */
const createQueue = (signal: AbortSignal) => {
  let commands: QueuedCommand[] = [];
  let run: ((command: QueuedCommand) => void) | undefined;
  let scheduled = false;
  const schedule = () => {
    if (run && !scheduled && commands.length) {
      scheduled = true;
      later(signal, 0, () => {
        scheduled = false;
        const batch = commands;
        commands = [];
        for (const command of batch) {
          // An earlier command can withdraw consent.
          if (signal.aborted) {
            return;
          }
          run?.(command);
        }
        schedule();
      });
    }
  };
  return {
    push(command: QueuedCommand) {
      if (!signal.aborted) {
        commands.push(command);
        schedule();
      }
    },
    start(handler: (command: QueuedCommand) => void) {
      run = handler;
      schedule();
    },
  };
};

/** Keep the clock of the server, which names its time in seconds. */
const createClock = (state: Fields) => {
  let offset = 0;
  return {
    now: () => new Date(Date.now() + offset),
    set() {
      const time = Number(state.respTime);
      offset =
        state.respTime === undefined || Number.isNaN(time)
          ? 0
          : (time - Math.floor(Date.now() / 1000)) * 1000;
    },
  };
};

/** Call the page only while the tag runs, and give evaluators their code by id. */
const guardHooks = (
  hooks: Hooks,
  data: SiteData,
  signal: AbortSignal
): Hooks => {
  const { evaluate, onCampaignScript, onError, onFindifyScript } = hooks;
  return {
    ...hooks,
    ...(evaluate && {
      evaluate: ({ code, id }) =>
        signal.aborted
          ? undefined
          : evaluate({
              code: code || (data.oevals?.[id ?? ""]?.code ?? ""),
              id,
            }),
    }),
    ...(onCampaignScript && {
      onCampaignScript(script) {
        if (!signal.aborted) {
          onCampaignScript(script);
        }
      },
    }),
    ...(onError && {
      onError(name, message) {
        if (!signal.aborted) {
          onError(name, message);
        }
      },
    }),
    ...(onFindifyScript && {
      onFindifyScript(address) {
        if (!signal.aborted) {
          onFindifyScript(address);
        }
      },
    }),
  };
};

interface LateRuntime {
  context?: ContextStore;
  storage?: SiteStorage;
}
interface LateParts {
  recommendations?: Recommendations;
}

const createRuntime = (
  { data, hooks, hosts, nonce, section, state }: TagSettings,
  signal: AbortSignal,
  publish: Hub["publish"]
) => {
  const enabled = (feature: string) =>
    Boolean(data.sectionFeatures?.[feature]?.enabled);
  const guarded = guardHooks(hooks, data, signal);
  const channel = createHub(signal, (name, message) =>
    guarded.onError?.(name, message)
  );
  // These need parts that in turn need them.
  const late: LateRuntime = {};
  const consent = createActiveConsent({
    enabled:
      enabled("ACTIVE_CONSENT") ||
      (isPreviewSession() && queryValue("dyPreviewType") === "acc"),
    known: createStorage(section, () => false).read("_dyid") !== null,
    signal,
    state,
    storage: () => {
      late.storage ??= createStorage(section, consent.isOptedOut);
      return late.storage;
    },
  });
  const storage = createStorage(section, consent.isOptedOut);
  late.storage = storage;
  const clock = createClock(state);
  const session = createSession(storage);
  const runtime: Runtime = {
    consent,
    context: () => late.context?.current(),
    counters: createCounters(storage, session),
    data,
    enabled,
    hooks: guarded,
    hosts,
    hub: { ...channel, publish },
    nonce,
    now: clock.now,
    section,
    session,
    signal,
    state,
    storage,
    visitor: () =>
      String(state.dyid || "") ||
      (storage.read("_dyid") ?? storage.read("_dyid_server") ?? ""),
  };
  late.context = createContext(runtime);
  return { channel, clock, context: late.context, runtime };
};

const createParts = (runtime: Runtime, send: Send) => {
  const { signal } = runtime;
  const experiments = createExperiments(runtime);
  const audiences = createAudiences(runtime);
  const reports = createReports(runtime, experiments, audiences, send);
  const rules = createRules(runtime, audiences);
  const lifecycle = createLifecycle(runtime, experiments, reports);
  const parameters = createParameters(runtime);
  const recommendationReports = createRecommendationReports(runtime, reports);
  const requests = createRecommendationRequests(
    runtime,
    audiences,
    rules,
    lifecycle,
    reports.metric
  );
  // Units and recommendations need each other.
  const late: LateParts = {};
  const units = createUnits(runtime, reports, (widget) =>
    late.recommendations?.strategyOf(widget)
  );
  const recommendations = createRecommendations(runtime, {
    experiments,
    parameters,
    recommendationReports,
    reports,
    requests,
    units,
  });
  late.recommendations = recommendations;
  const renderer = createRenderer(runtime, parameters);
  const triggers = createTriggers(runtime);
  const frequency = createFrequency(runtime);
  const google = createGoogle(runtime);
  const overlays = createOverlays(signal);
  const campaigns = createCampaigns(runtime, {
    affinity: createAffinity(runtime),
    decider: createDecider(experiments),
    experiments,
    frequency,
    generated: createGenerated(runtime),
    lifecycle,
    masking: createMasking(runtime),
    parameters,
    rules,
    show: createShow(runtime, {
      google,
      lifecycle,
      notifications: createNotifications(signal),
      overlays,
      recommendations,
      renderer,
      reports,
      send,
      units,
    }),
    triggers,
  });
  const placements = createPlacements(runtime, {
    campaigns,
    parameters,
    recommendations,
    renderer,
  });
  return {
    audiences,
    campaigns,
    experiments,
    findify: createFindify(runtime),
    frequency,
    google,
    lifecycle,
    pageTools: createPageTools(runtime, { overlays, rules, units }),
    parameters,
    placements,
    recommendationReports,
    recommendations,
    reports,
    requests,
    rules,
    triggers,
    units,
    visitorData: createVisitorData(runtime),
  };
};
type Parts = ReturnType<typeof createParts>;

/** Read values that the server writes as JavaScript, through the hook. */
const readServerCode = async ({ hooks, state }: Runtime) => {
  const evaluate = async (code: Value) => {
    let value: Value;
    try {
      value = await hooks.evaluate?.({ code: String(code) });
    } catch (error) {
      hooks.onError?.("visitor state", String(error));
    }
    return value;
  };
  if (state.segdef) {
    state.segdef = (await evaluate(state.segdef)) ?? state.segdef;
  }
  for (const goal of listOf(state.goalScripts).map((item) => fieldsOf(item))) {
    // oxlint-disable-next-line no-await-in-loop -- Goals run in their own order.
    const value = await evaluate(goal.script);
    if (value !== null && value !== "" && Number(value)) {
      goal.val = Number(value);
    }
  }
};

/** The visitor details that campaigns read before the server answers. */
const restoreDevice = ({ state, storage }: Runtime) => {
  const device = storage.read("_dy_device");
  const source = storage.read("_dy_tsrc");
  if (state.deviceInfo === undefined && device) {
    state.deviceInfo = JSON.parse(device);
  }
  if (state.trafficSource === undefined && source) {
    state.trafficSource = source;
  }
};

/** Keep the visitor's state up to date with the page and its events. */
const followState = (
  runtime: Runtime,
  context: ContextStore,
  { audiences, experiments, triggers }: Parts,
  onFirst: () => void
) => {
  const { consent, counters, enabled, hub, session, signal, state } = runtime;
  const visitorState = createState(runtime);
  let first: Promise<boolean> | undefined;
  let round = 0;
  const contextText = () => JSON.stringify(context.current());

  const reload = async () => {
    session.extend();
    experiments.newPage();
    return await visitorState.load();
  };
  const loadFirst = async () => {
    // The page may still change its settings while its own script runs.
    await Promise.resolve();
    const before = contextText();
    let loaded = await visitorState.load();
    if (loaded && before !== contextText()) {
      loaded = await reload();
    }
    if (loaded) {
      if (!enabled("EVAL_TAGS_AFTER_AUDIENCE")) {
        triggers.serverReady();
      }
      if (consent.isOptedOut()) {
        consent.whenAllowed(() => {
          void reload();
        });
      }
      hub.publish("st-ready");
      onFirst();
    }
    return loaded;
  };
  const load = () => {
    if (visitorState.isLoaded) {
      return reload();
    }
    first ??= loadFirst();
    return first;
  };
  const announce = () => {
    state.spaReady = true;
    hub.publish("spa-ready");
  };
  const refresh = async () => {
    if (context.current() && (await load())) {
      announce();
    }
  };
  const followContext = async () => {
    round += 1;
    const current = round;
    const loaded = await load();
    if (loaded && current === round && !signal.aborted) {
      audiences.start();
      announce();
    }
  };

  let cancelQuiet: (() => void) | undefined;
  let cancelLongest: (() => void) | undefined;
  let cancelAgain: (() => void) | undefined;
  let firstEvent: number | undefined;
  const renew = () => {
    cancelQuiet?.();
    cancelLongest?.();
    void refresh();
  };
  /** The longest wait counts from the first event of the page only. */
  const renewSoon = () => {
    cancelQuiet?.();
    cancelQuiet = later(signal, refreshDelay, renew);
    if (firstEvent === undefined) {
      firstEvent = Date.now();
      cancelLongest = later(signal, longestRefresh, renew);
      return;
    }
    const passed = Date.now() - firstEvent;
    if (passed > refreshDelay && passed < longestRefresh) {
      cancelAgain?.();
      cancelAgain = later(signal, refreshDelay, renewSoon);
    }
  };
  hub.on("dy-event", renewSoon);
  context.onChange((next) => {
    if (next) {
      void followContext();
    }
  });
  return {
    campaignLoaded: visitorState.campaignLoaded,
    /** From now on, a new context means a new page. */
    watchPages: () =>
      context.onChange(() => {
        state.spaReady = false;
        session.extend();
        experiments.newPage();
        counters.countSession();
      }),
  };
};

/** Run the published campaigns of a section. */
export const startTag = (settings: TagSettings, signal: AbortSignal) => {
  const queue = createQueue(signal);
  const send: Send = (name, ...[value]) => queue.push([name, value]);
  const { channel, clock, context, runtime } = createRuntime(
    settings,
    signal,
    (on, ...args) => send("pub", { args, on })
  );
  const parts = createParts(runtime, send);
  const { audiences, experiments, placements, reports, visitorData } = parts;
  const { counters, enabled, hooks, hub, session, state, storage } = runtime;
  let isReady = false;
  const waiting: (() => void)[] = [];
  const whenReady = (task: () => void) => {
    if (isReady) {
      task();
    } else {
      waiting.push(task);
    }
  };
  const sendPage = (address?: string, count = false) => {
    reports.reportPage(address, count);
    visitorData.mirrorCookie();
  };
  const sendFirstPage = () => {
    if (enabled("SPA_FLOW")) {
      return;
    }
    if (!state.waitForContextBeforeUia || context.current()) {
      sendPage();
      return;
    }
    let sent = false;
    const once = () => {
      if (!sent) {
        sent = true;
        sendPage();
      }
    };
    context.onChange(once);
    later(signal, contextTimeout, once);
  };
  /** Work that needs what the server knows of the visitor. */
  const collect = async () => {
    clock.set();
    if (runtime.visitor()) {
      storage.write("_dyid", runtime.visitor());
    }
    audiences.reportPage(referrerSource(state), reports.address());
    if (state.segdef || listOf(state.goalScripts).length) {
      await readServerCode(runtime);
    }
    if (signal.aborted) {
      return;
    }
    reports.resend();
    const handlers = createHandlers(runtime, {
      context,
      findify: parts.findify,
      hub: channel,
      optInKey: settings.optInKey,
      placements,
      reports,
      sendPage,
      visitorData,
    });
    queue.start((command) => {
      try {
        runCommand(handlers, command);
      } catch (error) {
        hooks.onError?.(String(command[0]), String(error));
      }
    });
    isReady = true;
    for (const task of waiting.splice(0)) {
      task();
    }
    if (signal.aborted) {
      return;
    }
    parts.units.start();
    parts.recommendationReports.start();
    rememberDevice(state, storage);
    sendFirstPage();
    visitorData.syncAppNexus();
    visitorData.syncTealium();
    // The queue gives out its first reports before this runs.
    later(signal, 0, () => {
      reports.startBatches();
      if (enabled("EVAL_TAGS_AFTER_AUDIENCE")) {
        parts.triggers.serverReady();
      }
    });
  };

  runtime.consent.start();
  session.extend();
  rememberSource(storage, session);
  const pages = followState(runtime, context, parts, () => {
    void collect();
  });
  context.start();
  const preview = queryValue("dyPreview");
  if (preview) {
    storage.write("_dy_preview_", preview);
  }
  experiments.newPage();
  counters.start();
  hub.on("dy-event", (_event, name) =>
    counters.mark(`lastEvent_${String(name)}`)
  );
  for (const type of ["beforeunload", "pagehide"]) {
    window.addEventListener(type, () => counters.mark("lastPV"), {
      once: true,
      signal,
    });
  }
  addCommonStyle(signal, settings.nonce);
  const getter = Object.entries(runtime.data.oevals ?? {}).find(
    ([, { type }]) => type === "context"
  );
  if (getter) {
    void hooks.evaluate?.({ code: getter[1].code ?? "", id: getter[0] });
  }
  parts.findify.start();
  experiments.refresh();
  parts.frequency.clean();
  pages.watchPages();
  parts.requests.start();
  restoreDevice(runtime);
  startMuse(runtime, { ...parts, context, send });
  parts.campaigns.start();

  const choices = createChoices(runtime, {
    experiments,
    findCampaign: (name) =>
      isNumber(name) ? String(name) : parts.campaigns.findId(name),
    reports,
    rules: parts.rules,
    whenReady,
  });
  const legacy = createLegacyUnits(runtime, {
    choices,
    experiments,
    units: parts.units,
  });
  return {
    context,
    parts,
    push: queue.push,
    reports,
    runtime,
    send,
    /** Functions that `window.DY` and `window.$dy` offer. */
    shared: parts.pageTools.shared,
    sliders: parts.pageTools.sliders,
    /** The functions that pages find in `window.DYO`. */
    tools: {
      ...parts.pageTools.tools,
      ...choices,
      ...legacy,
      ...placements,
      Findify: parts.findify.tools,
      callCookieMirror: visitorData.mirrorCookie,
      getUserObjectsAndVariations: () => userObjects(runtime, experiments),
      isInAudience: async (audience: Value) =>
        await Promise.resolve(audiences.groupsPass(audience)),
      loadSTHook: pages.campaignLoaded,
      recommendations: {
        registerElementsAndServerData: registerElements(
          runtime,
          parts.recommendations
        ),
      },
      reportExperimentEvent(name: number | string) {
        const experiment = experiments.find(name);
        if (experiment) {
          send("experiment", { name: experiment.name });
        }
      },
      setAndPublishContext(value: Parameters<typeof context.set>[0]) {
        context.assign(value);
        send("context", { type: "", ...fieldsOf(value) });
      },
    },
    visitorData,
    whenReady,
  };
};
export type Tag = ReturnType<typeof startTag>;
