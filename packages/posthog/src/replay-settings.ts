import type { Persistence } from "./persistence.js";
import { stored } from "./property-names.js";
import {
  isFlag,
  isMissing,
  isRecord,
  isText,
  leadingNumber,
  listOf,
  numberOf,
  parseJson,
  recordOf,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

const longestAge = 3_600_000;

export interface LinkedFlag {
  flag: string;
  variant?: string | undefined;
}
export interface EventCondition {
  name: string;
  filters: Value;
}
export interface TriggerGroup {
  id: string;
  name: string;
  sampleRate: number;
  minimumDuration: number | undefined;
  matchAny: boolean;
  events: EventCondition[];
  urls: string[];
  flag: LinkedFlag | undefined;
  filters: Value;
}
/** The project's replay settings in the form that this package uses. */
export interface ReplaySettings {
  enabled: boolean;
  cachedAt: number | undefined;
  endpoint: string;
  sampleRate: number | undefined;
  minimumDuration: number | undefined;
  matchAny: boolean;
  matchType: string | undefined;
  urlTriggers: string[];
  urlBlocklist: string[];
  eventTriggers: string[];
  linkedFlag: LinkedFlag | undefined;
  groups: TriggerGroup[];
  consoleLogs: boolean;
  canvas: Properties;
  masking: Properties | undefined;
  network: Properties;
}

const patternsOf = (value: Value) =>
  listOf(value)
    .map(recordOf)
    .filter(({ matching }) => matching === "regex")
    .map(({ url }) => String(url));
const flagOf = (value: Value): LinkedFlag | undefined => {
  if (isText(value)) {
    return value ? { flag: value } : undefined;
  }
  const { flag, variant } = recordOf(value);
  return isText(flag)
    ? { flag, variant: textOf(variant) || undefined }
    : undefined;
};
const groupOf = (value: Value): TriggerGroup => {
  const group = recordOf(value);
  const conditions = recordOf(group.conditions);
  return {
    events: listOf(conditions.events)
      .map(recordOf)
      .map(({ name, properties }) => ({
        filters: properties,
        name: String(name),
      })),
    filters: conditions.properties,
    flag: flagOf(conditions.flag),
    id: String(group.id),
    matchAny: conditions.matchType === "any",
    minimumDuration: numberOf(group.minDurationMs),
    name: textOf(group.name) ?? "",
    sampleRate: numberOf(group.sampleRate) ?? 1,
    urls: patternsOf(conditions.urls),
  };
};

/** Read the settings that the last response left in storage. */
export const readReplaySettings = (
  persistence: Persistence
): ReplaySettings | undefined => {
  const value = persistence.get(stored.replayConfig);
  const saved = isText(value) ? parseJson(value) : value;
  if (!isRecord(saved)) {
    return;
  }
  return {
    cachedAt: numberOf(saved.cache_timestamp),
    canvas: recordOf(saved.canvasRecording),
    consoleLogs: saved.consoleLogRecordingEnabled === true,
    enabled: Boolean(saved.enabled),
    endpoint: textOf(saved.endpoint) || "/s/",
    eventTriggers: textsOf(saved.eventTriggers),
    groups: saved.version === 2 ? listOf(saved.triggerGroups).map(groupOf) : [],
    linkedFlag: flagOf(saved.linkedFlag),
    masking: isRecord(saved.masking) ? saved.masking : undefined,
    matchAny: saved.triggerMatchType === "any",
    matchType: textOf(saved.triggerMatchType),
    minimumDuration: numberOf(saved.minimumDurationMilliseconds),
    network: recordOf(saved.networkPayloadCapture),
    sampleRate: numberOf(saved.sampleRate),
    urlBlocklist: patternsOf(saved.urlBlocklist),
    urlTriggers: patternsOf(saved.urlTriggers),
  };
};
export const isFreshSettings = ({ cachedAt }: ReplaySettings) =>
  cachedAt !== undefined && Date.now() - cachedAt <= longestAge;

const rateOf = (value: Value) => {
  if (isMissing(value)) {
    return;
  }
  const rate = leadingNumber(String(value));
  return rate >= 0 && rate <= 1 ? rate : undefined;
};
/** Combine the project's settings with the page's sample rate, and store them for the next page. */
export const saveReplaySettings = (
  persistence: Persistence,
  settings: Properties,
  pageRate: number | undefined
) => {
  const replay = recordOf(settings.sessionRecording);
  const sampleRate = rateOf(pageRate) ?? rateOf(replay.sampleRate) ?? null;
  if (sampleRate === null) {
    persistence.unregister(stored.sampled, stored.sampleRate);
  }
  const { minimumDurationMilliseconds: minimum } = replay;
  persistence.register({
    [stored.replayConfig]: {
      cache_timestamp: Date.now(),
      enabled:
        !isFlag(settings.sessionRecording) &&
        Boolean(settings.sessionRecording),
      ...replay,
      canvasRecording: {
        enabled: replay.recordCanvas,
        fps: replay.canvasFps,
        quality: replay.canvasQuality,
      },
      minimumDurationMilliseconds: minimum === undefined ? null : minimum,
      networkPayloadCapture: {
        capturePerformance: settings.capturePerformance,
        ...recordOf(replay.networkPayloadCapture),
      },
      sampleRate,
    },
  });
};
