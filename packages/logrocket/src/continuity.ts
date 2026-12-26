import { randomId } from "@ownside/core/crypto";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Activity } from "./activity.js";
import type { CustomEvents } from "./custom-events.js";
import { readDedupConfig, sameDedupConfig } from "./dedup.js";
import type { Diagnostics } from "./diagnostics.js";
import type { Encoder } from "./encoder.js";
import type { Enrichment } from "./enrich.js";
import type { Filters } from "./filters.js";
import { ownFrameID } from "./frames.js";
import type { Guides } from "./guides.js";
import type { Identity } from "./identity.js";
import type { RemoteSettings } from "./instructions.js";
import {
  arrayOf,
  isBoolean,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
  numericOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { Limits } from "./limits.js";
import type { createAudit } from "./monitors.js";
import type { Settings } from "./options.js";
import type { Pending } from "./pending.js";
import type { Queue } from "./queue.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";
import {
  hasStored,
  readBodySources,
  restoreInfo,
  writeStored,
} from "./stored.js";
import type { StoredPage } from "./stored.js";
import type { Vitals } from "./vitals.js";

const shortVisit = 5000;
const mostShortVisits = 20;
const reduxFeature = "redux";

/** What a session consists of besides its identifiers. */
export interface SessionParts {
  activity: Activity;
  audit: ReturnType<typeof createAudit>;
  customEvents: CustomEvents;
  diagnostics: Diagnostics;
  encoder: Encoder;
  enrichment: Enrichment;
  identity: Identity;
  limits: Limits;
  /** Work that this session has done and must not repeat. */
  once: Set<string>;
  pending: Pending;
  queue: Queue;
  remote: RemoteSettings;
  session: Session;
  sink: Sink;
  vitals: Vitals;
}
export interface Continuity {
  filters: Item;
  guides: Item;
  /** Short page views in a row, which reload loops cause. */
  shortVisits: number;
}
const nothing: Continuity = {
  filters: undefined,
  guides: undefined,
  shortVisits: 0,
};

const readLogs = (stored: Item) =>
  arrayOf(stored).flatMap((entry) => {
    const { message, recordingID, time } = itemsOf(entry);
    return isString(message) && isString(recordingID) && isNumeric(time)
      ? [{ message, recordingID, time }]
      : [];
  });
const readParams = (stored: Item): Fields => {
  const text = JSON.stringify(itemsOf(stored));
  return fieldsOf(JSON.parse(text));
};

const restorePage = (
  { activity, diagnostics, identity, pending, session, vitals }: SessionParts,
  { page: found, session: stored }: StoredPage
) => {
  const isForeign = found !== undefined && found.unloadID !== stored.unloadID;
  if (isForeign) {
    diagnostics.addStateLog(
      "skipped waiting events that belong to another page"
    );
  }
  const page = isForeign ? undefined : found;
  const unload: Items = {
    ...stored,
    didSkipSerializingEvents: Boolean(page?.didSkipSerializingEvents),
    pendingEventCount: -1,
    pendingReadFailed: true,
    pendingSeqID: -1,
  };
  if (page && Array.isArray(page.events)) {
    const seqID = numericOf(page.seqID);
    unload.pendingEventCount = pending.restore(page.events);
    unload.pendingReadFailed = false;
    unload.pendingSeqID = seqID ?? -1;
    if (!page.didSkipSerializingEvents && seqID !== undefined) {
      diagnostics.verbose(`stored events go on at ${seqID}`);
      session.info.seqID = seqID;
      session.info.seenSeqID = seqID;
    }
  } else {
    diagnostics.verbose(
      page ? "the stored events are no list" : "no pending data found"
    );
  }
  activity.restore(stored, page);
  if (page?.webVitalsManagerData) {
    vitals.restore(page.webVitalsManagerData);
  }
  identity.restore({
    seenUsers: stored.seenUsers,
    user: page?.lastIdentifyCall,
  });
  return { page, unload };
};

/** Continue the session that the previous page of this tab stored. */
export const restoreSession = (
  parts: SessionParts,
  stored: StoredPage,
  { isReload, settings }: { isReload: boolean; settings: Settings }
): Continuity => {
  const { audit, customEvents, diagnostics, encoder, enrichment } = parts;
  const { limits, once, queue, remote, session, sink } = parts;
  const { info, status } = session;
  const { session: fields } = stored;
  const age = info.startTime - (numericOf(fields.time) ?? 0);
  if (age > settings.newSessionTimeThreshold) {
    diagnostics.verbose(
      `the stored session is ${age} ms old, which is too much`
    );
    return nothing;
  }
  restoreInfo(info, fields);
  diagnostics.restore({
    isVerbose: isBoolean(fields.hasVerboseDebug)
      ? fields.hasVerboseDebug
      : undefined,
    logs: readLogs(fields.stateLogs),
  });
  if (isReload) {
    diagnostics.addStateLog("page reloaded");
  }
  enrichment.restore(fields);
  customEvents.restore(fields);
  if (fields.shouldAuditPII) {
    audit.start();
  }
  for (const key of arrayOf(fields.oncePerSessionHandlersRunThisSession)) {
    once.add(String(key));
  }
  remote.params = readParams(fields.extraQsParams);
  status.isReduxDisabled = arrayOf(fields.disabledRecordingFeatures).includes(
    reduxFeature
  );
  if (isItems(fields.streamLimits)) {
    const limitsOfStreams = fields.streamLimits;
    remote.streamLimits = limitsOfStreams;
    queue.configure(
      "CONFIGURE_STREAM_LIMIT",
      { streams: limitsOfStreams },
      () => encoder.streams.configure(limitsOfStreams)
    );
  }
  if (fields.networkBodyDeduplicationConfig) {
    const config = readDedupConfig(fields.networkBodyDeduplicationConfig);
    const sources = readBodySources(fields.unloadID, info);
    limits.seed(sources ?? []);
    if (!sameDedupConfig(encoder.dedup.config, config)) {
      queue.configure(
        "CONFIGURE_NETWORK_BODY_DEDUPLICATION",
        { config: { ...config } },
        () => encoder.dedup.configure(config)
      );
    }
    if (sources && config.mode !== "disabled" && config.scope === "tab") {
      const { recordingID, sentSeqID, sessionID } = info;
      const details = {
        acknowledgedSeqID: sentSeqID,
        recordingID,
        sessionID,
        sources: sources.map(({ key, seqID }) => [key, seqID]),
      };
      queue.configure("SEED_NETWORK_BODY_SOURCES", details, () =>
        encoder.dedup.seed(info, sources, sentSeqID)
      );
    }
  }
  remote.svgInterval =
    numericOf(
      member(fields.elementThrottleOptions, "svgAttributeIntervalMs")
    ) ?? remote.svgInterval;
  diagnostics.verbose(`stored session goes on at ${String(fields.seqID)}`);
  const { page, unload } = restorePage(parts, stored);
  sink.add("browser.UnloadEvent", () => unload, {
    threadID: numericOf(fields.threadID),
    time: numericOf(fields.time),
  });
  return {
    filters: page?.filterManagerData,
    guides: page?.guidesManagerData,
    shortVisits: numericOf(fields.serialUnloadCount) ?? 0,
  };
};

/** Keep what the next page of this tab needs to continue the session. */
export const storeSession = (
  parts: SessionParts,
  appID: string,
  {
    filters,
    guides,
    isFrame,
    loadTime,
    shortVisits: before,
  }: {
    filters: Filters;
    guides: Guides;
    isFrame: boolean;
    loadTime: number;
    shortVisits: number;
  }
) => {
  const { activity, audit, customEvents, diagnostics, encoder } = parts;
  const { enrichment, identity, limits, once, pending, remote, session } =
    parts;
  const { info, status } = session;
  const now = Date.now();
  const shortVisits = now - loadTime < shortVisit ? before + 1 : 0;
  const didSkip = shortVisits >= mostShortVisits;
  if (didSkip) {
    console.warn(
      "LogRocket: events are not kept for the next page:",
      `over ${mostShortVisits} short visits in a row`
    );
    diagnostics.addStateLog("skipping unload event caching");
  } else {
    diagnostics.verbose(`unload serializing ${pending.count} events`);
  }
  if (isFrame && hasStored()) {
    return;
  }
  diagnostics.addStateLog("page unloaded");
  const unloadID = randomId();
  const summary = activity.store();
  const { config } = encoder.dedup;
  const sources = limits.sources().map((entry) => [...entry]);
  writeStored({
    network:
      isFrame || config.mode === "disabled" || config.scope !== "tab"
        ? undefined
        : {
            recordingID: info.recordingID,
            sessionID: info.sessionID,
            sources,
            tabID: info.tabID,
            unloadID,
          },
    optional: {
      filterManagerData: filters.store(),
      guidesManagerData: guides.store(),
      webVitalsManagerData: parts.vitals.store(),
    },
    page: {
      ...summary.page,
      didSkipSerializingEvents: didSkip,
      events: didSkip ? [] : pending.store().map((entry) => ({ ...entry })),
      lastIdentifyCall: identity.current && { ...identity.current },
      seqID: info.seenSeqID,
      unloadID,
    },
    session: {
      ...summary.session,
      ...enrichment.store(),
      ...customEvents.store(),
      allowThirdPartyUrls: enrichment.state.allowsThirdParties,
      appID,
      capturedTabBytes: info.capturedBytes,
      disabledRecordingFeatures: status.isReduxDisabled ? [reduxFeature] : [],
      elementThrottleOptions: { svgAttributeIntervalMs: remote.svgInterval },
      extraQsParams: { ...remote.params },
      hasVerboseDebug: diagnostics.isVerbose,
      iframeNodeID: ownFrameID(),
      isParent: !isFrame,
      lookbackEnabled: info.lookbackEnabled,
      lookbackLoopCount: info.lookbackLoopCount,
      networkBodyDeduplicationConfig: { ...config },
      oncePerSessionHandlersRunThisSession: [...once],
      originalStartTime: info.originalStartTime,
      perTabByteLimit: info.allowedBytes,
      recordingConditionThreshold: info.recordingConditionThreshold,
      recordingID: info.recordingID,
      recordingStatusesNested: info.recordingStatuses,
      seenUsers: identity.seen.map((user) => ({ ...user })),
      seqID: info.sentSeqID,
      serialUnloadCount: shortVisits,
      sessionID: info.sessionID,
      shouldAuditPII: audit.isEnabled,
      startTime: info.startTime,
      stateLogs: diagnostics.logs(),
      streamLimits: remote.streamLimits,
      tabID: info.tabID,
      threadID: info.threadID,
      time: now,
      triggeredSessions: info.triggeredSessions,
      unloadID,
      webViewID: info.webViewID,
    },
  });
};
