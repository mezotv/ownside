import { later } from "@ownside/core/client";
import { readHints } from "@ownside/core/hints";
import type { Fields } from "@ownside/core/values";

import { createActivity } from "./activity.js";
import { createAssets } from "./assets.js";
import { createCapture } from "./capture.js";
import type { Print } from "./capture.js";
import { restoreSession, storeSession } from "./continuity.js";
import type { Continuity, SessionParts } from "./continuity.js";
import { createSessionCookies, getCookie, isWithin } from "./cookies.js";
import { createCustomEvents } from "./custom-events.js";
import type { CustomStates } from "./custom-states.js";
import { createDeadClicks } from "./dead-clicks.js";
import { createDiagnostics } from "./diagnostics.js";
import { createEncoder } from "./encoder.js";
import type { EncodedEvent, RecordedEvent } from "./encoder.js";
import { createEnrichment } from "./enrich.js";
import { createFilters } from "./filters.js";
import { createFrames } from "./frames.js";
import { createGuides, readGuideMode } from "./guides.js";
import type { Guides } from "./guides.js";
import { createIdentity } from "./identity.js";
import { createInstructions } from "./instructions.js";
import type { RemoteSettings } from "./instructions.js";
import { arrayOf, inspect, isNumeric, member } from "./items.js";
import type { Item } from "./items.js";
import { createLimits } from "./limits.js";
import { describeSession } from "./metadata.js";
import {
  createAudit,
  createSlowNetwork,
  reportSurveyAnswer,
} from "./monitors.js";
import { nested } from "./nested.js";
import { createObservers } from "./observers.js";
import { describeOptions, readSettings } from "./options.js";
import type { LogRocketOptions } from "./options.js";
import { createPage } from "./page.js";
import { createPending } from "./pending.js";
import { observePerformance } from "./performance.js";
import { createQueue } from "./queue.js";
import { quotaMessage } from "./relay.js";
import { createSession } from "./session.js";
import type { SessionHooks, StartOptions } from "./session.js";
import { readStored, removeStored } from "./stored.js";
import { createUploader } from "./uploader.js";
import type { UploaderHooks } from "./uploader.js";
import { createVisibleElements, recordedText } from "./visible-elements.js";
import type { VisibleElements } from "./visible-elements.js";
import { createVitals } from "./vitals.js";
import type { Vitals } from "./vitals.js";
import { createWebView } from "./webview.js";

const defaultSvgInterval = 500;
const snapshotMargin = 500;
const guideStateTimeout = 5000;

interface RecorderOptions {
  appID: string;
  /** The page came back from the back/forward cache. */
  isReload: boolean;
  loadTime: number;
  options: LogRocketOptions;
  /** Aborts when nothing more may be sent, not even what is on its way. */
  permission: AbortSignal;
  print: Print;
  sdkVersion: string;
  signal: AbortSignal;
  states: CustomStates | undefined;
}
/** Modules that earlier ones reach through this record, because they start later. */
interface LateParts {
  guides?: Guides;
  onEncoded?: (encoded: EncodedEvent) => void;
  startObservers?: () => void;
  visible?: VisibleElements;
  vitals?: Vitals;
}
const ignore = () => {
  // Replaced as soon as the module that answers exists.
};
const sessionHooks = (): SessionHooks => ({
  addStateLog: ignore,
  clearPending: ignore,
  isSending: () => false,
  onActivity: ignore,
  onActivityTime: ignore,
  onBufferOverflow: ignore,
  onNewSession: ignore,
  onThreshold: ignore,
  pendingSize: () => 0,
});
const uploadHooks = (): UploaderHooks => ({
  onComplete: ignore,
  onDelivered: ignore,
  onRelay: () => true,
  onShutdown: ignore,
  params: () => ({}),
});
/** Cookies that some customers need to replay protected assets. */
const readAssetCookies = (appID: string) => {
  const value = appID.startsWith("mvv2ld/") ? getCookie("wg") : undefined;
  return value ? { wg: value } : {};
};
const isSandboxed = () =>
  member(member(inspect(window), "__SDKCONFIG__"), "isSFEC") === true;

/** Record one life of the page, from its start until it is left or cached. */
export const createRecorder = ({
  appID,
  isReload,
  loadTime,
  options,
  permission,
  print,
  sdkVersion,
  signal: parent,
  states,
}: RecorderOptions) => {
  const life = nested(parent);
  const { signal } = life;
  const settings = readSettings(options, (message) => print("warn", message));
  const { rootHostname } = settings;
  const isRootUsable =
    settings.shouldConnectTabs &&
    rootHostname !== undefined &&
    isWithin(rootHostname, location.hostname);
  const hooks = sessionHooks();
  const session = createSession({
    cookies: createSessionCookies({
      appID,
      crossSite: settings.crossSite,
      rootHostname: isRootUsable ? rootHostname : undefined,
    }),
    hooks,
    settings,
    signal,
  });
  const { info, status } = session;
  const late: LateParts = {};
  const encoder = createEncoder();
  const queue = createQueue({
    encoder,
    onEncoded: (encoded) => late.onEncoded?.(encoded),
    signal,
  });
  const capture = createCapture({ print, queue, session, settings });
  const { sink } = capture;
  const diagnostics = createDiagnostics({
    appID,
    info: () => info,
    permission,
    sdkVersion,
    settings,
    usage: () => ({
      droppedStreamBytes: encoder.streams.dropped,
      ...(encoder.dedup.config.mode !== "disabled" && {
        networkBodyDeduplication: encoder.dedup.stats,
      }),
      wallByteStreams: queue.streams(),
      wallBytes: queue.bytes,
    }),
  });
  hooks.addStateLog = diagnostics.addStateLog;
  const { addStateLog, verbose } = diagnostics;
  const addDebugLog = (message: string) =>
    sink.add("DebugLog", () => ({ message }));

  const remote: RemoteSettings = {
    dashboardHost: settings.dashboardHost,
    isOverQuota: false,
    isPerformanceEnabled: false,
    params: {},
    streamLimits: undefined,
    svgInterval: undefined,
  };
  const pending = createPending();
  const uploads = uploadHooks();
  const once = new Set<string>();
  const oncePerSession = (key: string, work: () => void) => {
    if (!once.has(key)) {
      once.add(key);
      work();
    }
  };
  const audit = createAudit(sink);
  const identity = createIdentity({
    appID,
    onChange: (next) => late.guides?.switchIdentity(next),
    session,
    sink,
  });
  const enrichment = createEnrichment({
    auditRequest: audit.match,
    onRequest(url) {
      if (settings.shouldCaptureNPS) {
        reportSurveyAnswer(url, sink);
      }
    },
    release: settings.release,
    sink,
    user: () => identity.current,
  });
  const activity = createActivity({
    info,
    navigationStart: () => performance.timeOrigin,
    onNavigation: (time) => late.vitals?.recordNavigation(time),
    settings,
    sink,
    userID: () => identity.current?.userID,
  });
  const vitals = createVitals({
    currentUrl: activity.currentUrl,
    isNewTab: session.isNewTab,
    loadTime,
    session,
    settings,
    signal,
    sink,
  });
  late.vitals = vitals;
  const customEvents = createCustomEvents(sink, oncePerSession);
  const observers = createObservers(sink);

  let generation = 0;
  let snapshotTimer: (() => void) | undefined;
  let pageEvents = 0;
  let urlListeners: ((url: string) => void)[] = [];
  let hasSessionURL = false;
  let performanceLife: AbortController | undefined;
  let isStopped = false;

  const cancelSnapshot = () => {
    snapshotTimer?.();
    snapshotTimer = undefined;
  };
  /** Stop for good, because something went wrong or the server asked for it. */
  const shutDown = (reason = "", extra: Fields = {}) => {
    cancelSnapshot();
    generation += 1;
    late.guides?.shutdown();
    status.isDisabled = true;
    pending.clear();
    urlListeners = [];
    if (reason) {
      diagnostics.reportShutdown(reason, extra);
    }
  };
  const limits = createLimits({
    diagnostics,
    encoder,
    onShutdown: shutDown,
    pending,
    queue,
    session,
    settings,
    sink,
  });
  late.onEncoded = limits.receive;

  const webView = createWebView({
    addDebugLog,
    addStateLog,
    appID,
    onShutdown: shutDown,
    session,
    settings,
    signal,
  });
  const uploader = createUploader({
    appID,
    hooks: uploads,
    isNative: () => webView.isCurrent,
    onAcknowledged(owner, seqID) {
      if (encoder.dedup.config.mode !== "disabled") {
        queue.configure("ACKNOWLEDGE_UPLOAD", { ...owner, seqID }, () =>
          encoder.dedup.acknowledge(owner, seqID)
        );
      }
    },
    pending,
    permission,
    session,
    settings,
    signal,
  });
  const frames = createFrames({
    addDebugLog,
    addStateLog,
    appID,
    onChildFrame(iframeNodeID, tabID) {
      sink.add("browser.IframeInitEvent", () => ({ iframeNodeID, tabID }));
    },
    session,
    settings,
    signal,
  });
  const isFrame = frames.mode !== undefined;
  session.links.push(frames.link, webView.link);

  const parts: SessionParts = {
    activity,
    audit,
    customEvents,
    diagnostics,
    encoder,
    enrichment,
    identity,
    limits,
    once,
    pending,
    queue,
    remote,
    session,
    sink,
    vitals,
  };
  verbose("init");
  if (settings.shouldConnectTabs && rootHostname && !isRootUsable) {
    sink.log(
      "warn",
      `LogRocket: Ignoring rootHostname '${rootHostname}', the current host '${location.hostname}' is not a valid ancestor.`
    );
  }
  const { isForeign, stored } = settings.forceCleanStart
    ? { isForeign: undefined, stored: undefined }
    : readStored(appID, isFrame);
  const previous: Continuity = stored
    ? restoreSession(parts, stored, { isReload, settings })
    : { filters: undefined, guides: undefined, shortVisits: 0 };
  if (stored) {
    removeStored();
  }
  if (settings.enableVerboseLogging) {
    diagnostics.enableVerbose(100);
  }
  const isPreview = new URLSearchParams(location.search).has(
    "logrocket_survey_preview"
  );
  const storedGuides = isPreview ? undefined : previous.guides;

  const filters = createFilters({
    confirm(recordingID, sessionID, recordingConditionID) {
      if (session.confirm(recordingID, sessionID)) {
        sink.add("ConditionalRecordingConfirmation", () => ({
          recordingConditionID,
        }));
      }
    },
    queue,
    session,
    sink,
    stored: previous.filters,
  });
  status.didSetupFilters = filters.isConfigured;
  const deadClicks = createDeadClicks(
    sink,
    settings.clickEffectTimeout,
    signal
  );
  const page = createPage({
    assets: createAssets(
      sink,
      settings,
      signal,
      isReload ? performance.now() : 0
    ),
    cookies: readAssetCookies(appID),
    deadClicks,
    frames,
    isSandboxed: isSandboxed(),
    onClick() {
      enrichment.state.lastClick = Date.now();
    },
    onRedacted: audit.add,
    onScroll: activity.noteScroll,
    oncePerSession,
    settings,
    signal,
    sink,
    states,
    svgInterval: () => remote.svgInterval ?? defaultSvgInterval,
    waitingBytes: () => queue.bytes,
  });
  const visible = createVisibleElements({
    filters,
    find: page.mirror.nodeOf,
    isImmediate: settings.dom.disableVisibleElement === true,
    session,
    signal,
    sink,
    textOf: (element) => recordedText(element, page.mirror),
  });
  late.visible = visible;
  const guides = createGuides({
    allowsPreview: settings.allowGuidePreview === true,
    identity: identity.guideIdentity(),
    onReady: observers.start,
    readState: (owner, guideIDs) =>
      uploader.request(
        "/v1/guide-state",
        {
          guideIDs,
          identity: { scope: owner.scope, userKey: owner.userKey },
          version: 1,
        },
        guideStateTimeout
      ),
    signal,
    sink,
    stored: storedGuides,
  });
  late.guides = guides;
  for (const observer of [
    {
      isReady: () => filters.isConfigured,
      observe: (event: RecordedEvent) => filters.observe(event),
    },
    visible.observer,
    createSlowNetwork(enrichment, sink, signal),
    deadClicks.observer,
    guides.observer,
  ]) {
    observers.add(observer);
  }

  const stopPerformance = () => {
    performanceLife?.abort();
    performanceLife = undefined;
  };
  const startPerformance = () => {
    performanceLife = nested(signal);
    observePerformance(sink, performanceLife.signal, {
      busyFrames: !settings.disableBusyFramesTracker,
    });
  };
  const countForSnapshot = ({ type }: RecordedEvent) => {
    const { snapshotEventDelta } = settings.dom;
    if (snapshotEventDelta <= 0) {
      return;
    }
    if (type.startsWith("browser.")) {
      pageEvents += 1;
    }
    const isIdle =
      Date.now() - info.lastActivityTime >=
      settings.activeUserPingTimeout + snapshotMargin;
    if (snapshotTimer || pageEvents < snapshotEventDelta * (isIdle ? 1 : 2)) {
      return;
    }
    snapshotTimer = later(signal, 0, () => {
      capture.withFixedTime(page.snapshot);
      pageEvents = 0;
      snapshotTimer = undefined;
    });
  };
  capture.connect({
    activity,
    enrichment,
    observers,
    onAccepted(event) {
      limits.check();
      if (!status.isDisabled) {
        countForSnapshot(event);
      }
    },
    onIdle() {
      hasSessionURL = false;
    },
  });

  const describeAddress = () => {
    if (remote.isOverQuota) {
      return quotaMessage;
    }
    if (!hasSessionURL) {
      return null;
    }
    const url = `${remote.dashboardHost}/${appID}/s/${info.recordingID}/${info.sessionID}`;
    return status.isInactive
      ? `User was inactive for more than 30 minutes, recording was paused. Previous activity: ${url}`
      : `${url}?t=${Date.now()}`;
  };
  const announceAddress = () => {
    if (hasSessionURL) {
      return;
    }
    hasSessionURL = true;
    const url = describeAddress();
    if (url !== null) {
      for (const listener of urlListeners) {
        listener(url);
      }
    }
  };
  const fetchRelay = () => {
    const current = generation;
    uploader.fetchRelay(() => generation !== current);
  };
  Object.assign(uploads, {
    onComplete(isCurrent) {
      if (status.isTruncated) {
        shutDown("wasTruncated", {
          truncatedEventType: limits.truncatedType(),
        });
      }
      if (isCurrent) {
        diagnostics.settleVerbose();
      }
      const isHealthy = !status.isDisabled && !uploader.hasErrors;
      if (session.current() && (isHealthy || remote.isOverQuota)) {
        announceAddress();
      }
      diagnostics.sampleStats();
    },
    onDelivered: activity.onDelivered,
    onRelay: createInstructions({
      ...parts,
      filters,
      guides,
      observers,
      onPerformanceDisabled() {
        stopPerformance();
        page.stopHovers();
      },
      visible,
    }),
    onShutdown(reason, message) {
      if (message) {
        sink.log(...message);
      }
      shutDown(
        reason,
        reason === "pendingEvents" ? { pendingBytes: pending.sizes() } : {}
      );
    },
    params() {
      const { settle, user } = identity.params();
      settle?.();
      return {
        ...remote.params,
        ...user,
        ...(!settings.shouldCaptureIP && { ip: "f" }),
      };
    },
  } satisfies UploaderHooks);

  const config = describeOptions(options, isReload);
  const addClientHints = async () => {
    const hints = await readHints(["platform", "platformVersion"]);
    if (hints && !signal.aborted) {
      const { platform, platformVersion } = hints;
      sink.add("browser.ClientHintsEvent", () => ({
        platform,
        platformVersion,
      }));
    }
  };
  /** The events that every session begins with. */
  const open = (isNew: boolean) => {
    sink.add("Metadata", () =>
      describeSession({
        config,
        info,
        isForeignFrame: frames.mode === "cross-origin",
        isFrame,
        isInactive: !settings.autoStart,
        isWebView: webView.mode !== undefined,
        loadTime,
        logs: diagnostics.logs(),
        release: settings.release,
        sdkVersion,
        sharesConsoleErrors: Boolean(
          options.console?.shouldAggregateConsoleErrors
        ),
        sink,
        skippedStored: isForeign,
      })
    );
    if (isNew && identity.current) {
      identity.announce();
    } else if (!identity.current) {
      identity.identify();
    }
    vitals.start();
    const continued = session.takePrevious();
    if (continued) {
      sink.add("PreviousSession", () => ({ ...continued }));
    }
    void addClientHints();
  };
  const beginSession = ({
    isLookbackSnapshot = false,
    limitedReset = false,
  }: StartOptions) => {
    identity.reset(!limitedReset && info.clearsIdentifiedUser);
    activity.reset();
    customEvents.reset();
    once.clear();
    enrichment.reset();
    deadClicks.reset();
    cancelSnapshot();
    pageEvents = 0;
    hasSessionURL = false;
    remote.streamLimits = undefined;
    queue.configure("RESET_STREAM_LIMITER", {}, () => {
      encoder.streams.reset();
      encoder.dedup.reset();
    });
    limits.reset();
    if (isLookbackSnapshot) {
      limits.clearAll();
      guides.switchIdentity(identity.guideIdentity());
    } else {
      guides.reset();
      guides.switchIdentity(identity.guideIdentity());
      filters.reset();
      visible.reset();
      observers.reset();
      audit.reset();
      remote.params = {};
      generation += 1;
      fetchRelay();
    }
    if (limitedReset) {
      return;
    }
    open(true);
    session.postpone(() => {
      page.register();
      if (performanceLife) {
        stopPerformance();
        startPerformance();
      }
    });
  };
  Object.assign(hooks, {
    addStateLog,
    clearPending: limits.clear,
    isSending: uploader.isLoopSending,
    onActivity: activity.note,
    onActivityTime: activity.send,
    onBufferOverflow() {
      sink.log("warn", "LogRocket: Too many events were buffered.");
    },
    onNewSession: beginSession,
    onThreshold() {
      filters.configure();
      if (filters.isConfigured) {
        filters.setTriggers([], []);
        visible.configure();
      }
    },
    pendingSize: () => pending.size,
  } satisfies SessionHooks);

  later(signal, 0, () =>
    session.postpone(() => {
      page.register();
      startPerformance();
    })
  );
  session.start(() => open(false));
  const guideMode = readGuideMode(member(storedGuides, "guideStateMode"));
  if (filters.isConfigured && guideMode) {
    guides.setGuides(arrayOf(member(storedGuides, "guides")), guideMode);
    observers.start();
  } else {
    fetchRelay();
  }
  uploader.start();

  const isLive = () => !status.isUnloaded && !status.isDisabled;
  return {
    capture,
    customEvents,
    async flush() {
      queue.drain();
      await uploader.flush();
    },
    getSessionURL(listener: (url: string) => void) {
      const url = hasSessionURL ? describeAddress() : null;
      if (url !== null) {
        listener(url);
      }
      urlListeners.push(listener);
    },
    identify: identity.identify,
    info,
    isLive,
    navigationComplete(time: Item) {
      if (!isNumeric(time) || !(time > 0)) {
        sink.log(
          "warn",
          "LogRocket: navigationComplete() needs a positive time"
        );
        return;
      }
      activity.completeNavigation(time);
    },
    recordScroll: page.recordScroll,
    get recordingURL() {
      return describeAddress();
    },
    settings,
    sink,
    startNewSession() {
      verbose("startNewSession called");
      addStateLog("the page asked for a new session");
      session.startNext({ clearsIdentifiedUser: true });
      session.flush();
    },
    status,
    /** Stop recording and remove everything from the page. */
    stop() {
      if (isStopped) {
        return;
      }
      isStopped = true;
      generation += 1;
      status.isDisabled = true;
      status.isUnloaded = true;
      guides.shutdown();
      visible.stop();
      page.stop();
      life.abort();
      queue.clear();
      pending.clear();
    },
    /** Send and store what is left, because the page is hidden for good or cached. */
    unload() {
      if (!isLive()) {
        generation += 1;
        session.unload();
        return false;
      }
      visible.flush();
      vitals.flushSoft();
      queue.drain();
      uploader.sendLast();
      generation += 1;
      session.unload();
      storeSession(parts, appID, {
        filters,
        guides,
        isFrame,
        loadTime,
        shortVisits: previous.shortVisits,
      });
      return true;
    },
  };
};
export type Recorder = ReturnType<typeof createRecorder>;
