import type { Fields } from "@ownside/core/values";

import { readDedupConfig, sameDedupConfig } from "./dedup.js";
import type { Diagnostics } from "./diagnostics.js";
import type { Encoder } from "./encoder.js";
import type { Enrichment } from "./enrich.js";
import type { Filters } from "./filters.js";
import type { GuideMode, Guides } from "./guides.js";
import { readGuideMode } from "./guides.js";
import type { Identity } from "./identity.js";
import {
  arrayOf,
  isBoolean,
  isNumeric,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item } from "./items.js";
import type { Limits } from "./limits.js";
import type { createAudit } from "./monitors.js";
import type { Observers } from "./observers.js";
import type { Queue } from "./queue.js";
import { readRelay } from "./relay.js";
import type { RelayMessage } from "./relay.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";
import type { VisibleElements } from "./visible-elements.js";

/** Settings of a session that the server can change. */
export interface RemoteSettings {
  dashboardHost: string;
  isOverQuota: boolean;
  isPerformanceEnabled: boolean;
  /** Extra query parameters for uploads. */
  params: Fields;
  streamLimits: Item;
  /** Shortest time between two records of a changing SVG image. */
  svgInterval: number | undefined;
}
type Handlers = Readonly<Record<string, (data: Item) => void>>;
interface InstructionsOptions {
  audit: ReturnType<typeof createAudit>;
  diagnostics: Diagnostics;
  encoder: Encoder;
  enrichment: Enrichment;
  filters: Filters;
  guides: Guides;
  identity: Identity;
  limits: Limits;
  observers: Observers;
  /** Stop what only runs with performance monitoring. */
  onPerformanceDisabled: () => void;
  queue: Queue;
  remote: RemoteSettings;
  session: Session;
  sink: Sink;
  visible: VisibleElements;
}

const readParams = (data: Item) =>
  Object.fromEntries(
    Object.entries(itemsOf(data)).flatMap(([name, value]) =>
      isString(value) || isBoolean(value) || isNumeric(value)
        ? [[name, value]]
        : []
    )
  );

/** Apply the settings and triggers that the ingestion server answers with. */
export const createInstructions = ({
  audit,
  diagnostics,
  encoder,
  enrichment,
  filters,
  guides,
  identity,
  limits,
  observers,
  onPerformanceDisabled,
  queue,
  remote,
  session,
  sink,
  visible,
}: InstructionsOptions) => {
  const { info, status } = session;
  const refuse = (data: Item) => {
    const recordingID =
      stringOf(member(data, "recordingID")) ?? info.recordingID;
    const sessionID = numericOf(member(data, "sessionID")) ?? info.sessionID;
    if (!session.statusOf(recordingID, sessionID)) {
      session.setStatus(recordingID, sessionID, false);
    }
  };
  const handlers = {
    ALLOW_THIRD_PARTY_URLS(data) {
      enrichment.state.allowsThirdParties ||= Boolean(data);
    },
    BLOCK_RECORDING() {
      status.isDisabled = true;
    },
    CONFIGURE_ELEMENT_THROTTLE(data) {
      remote.svgInterval =
        numericOf(member(data, "svg-attribute-interval")) ?? remote.svgInterval;
    },
    CONFIGURE_NETWORK_BODY_DEDUPLICATION(data) {
      const config = readDedupConfig(data);
      if (!sameDedupConfig(encoder.dedup.config, config)) {
        queue.configure(
          "CONFIGURE_NETWORK_BODY_DEDUPLICATION",
          { config: { ...config } },
          () => encoder.dedup.configure(config)
        );
      }
    },
    CONFIGURE_STREAM_LIMIT(data) {
      remote.streamLimits = data;
      queue.configure("CONFIGURE_STREAM_LIMIT", { streams: data }, () =>
        encoder.streams.configure(data)
      );
    },
    CONTINUE_RECORDING: refuse,
    DASHBOARD_URL(data) {
      remote.dashboardHost =
        stringOf(member(data, "dashboardURL")) || remote.dashboardHost;
    },
    DEBUG(data) {
      const verbosity = Number(member(data, "verbosity") || 0);
      if (verbosity) {
        diagnostics.enableVerbose(verbosity);
      }
    },
    EXTRA_QS_PARAMS(data) {
      if (data) {
        remote.params = readParams(data);
      }
    },
    PERFORMANCE_MONITORING_ENABLED() {
      remote.isPerformanceEnabled = true;
    },
    PER_TAB_BYTE_LIMIT(data) {
      const limit = Number(member(data, "byteLimit") || 0);
      if (limit && Number.isFinite(limit)) {
        info.allowedBytes = limit;
      }
    },
    PII_AUDITING_ENABLED() {
      audit.start();
    },
    RECORDING_CONDITION_THRESHOLD(data) {
      const threshold = numericOf(member(data, "recordingConditionThreshold"));
      if (threshold) {
        info.recordingConditionThreshold = threshold;
        filters.configure();
      }
    },
    SESSIONS_TRIGGERED(data) {
      const delivered = new Set(
        arrayOf(member(data, "sessionIDs")).map(Number)
      );
      info.triggeredSessions = info.triggeredSessions.filter(
        (id) => !delivered.has(id)
      );
    },
    SUSPEND_RECORDING(data) {
      identity.forgetSeen();
      refuse(data);
    },
  } satisfies Handlers;
  const known = new Map<string, Handlers[string]>(Object.entries(handlers));
  const applyQuota = ({ quota }: RelayMessage) => {
    if (quota) {
      sink.log("warn", `LogRocket: ${quota} Disabling ...`);
      remote.isOverQuota = true;
      status.isDisabled = true;
    }
  };
  const setTriggers = (
    { conditions, filters: triggers }: ReturnType<typeof readRelay>,
    lookbackEnabled: boolean
  ) => {
    if (status.didSetupFilters) {
      return;
    }
    status.didSetupFilters = true;
    info.lookbackEnabled = lookbackEnabled;
    const hasConditions = filters.setTriggers(triggers, conditions);
    visible.configure();
    if (session.current() === undefined) {
      session.setStatus(info.recordingID, info.sessionID, !hasConditions);
    }
  };
  /** False keeps the uploaded events, because the server did not take them. */
  return (received: Item[]) => {
    const relay = readRelay(received);
    let guideMode: GuideMode = "disabled";
    for (const message of relay.messages) {
      const { data, type } = message;
      if (type === "START_NEW_SESSION") {
        diagnostics.addStateLog("the server asked for a new session");
        limits.clearAll();
        session.startNext({ shouldBuffer: false });
        return false;
      }
      if (type === "CONFIGURE_GUIDE_STATE") {
        guideMode = readGuideMode(member(data, "mode")) ?? guideMode;
      }
      applyQuota(message);
      known.get(type)?.(data);
    }
    const types = new Set(relay.messages.map(({ type }) => type));
    const isSuspended = types.has("SUSPEND_RECORDING");
    setTriggers(relay, !isSuspended && !types.has("CONTINUE_RECORDING"));
    guides.setGuides(relay.guides, guideMode);
    observers.start();
    if (!remote.isPerformanceEnabled) {
      onPerformanceDisabled();
    }
    return !isSuspended;
  };
};
