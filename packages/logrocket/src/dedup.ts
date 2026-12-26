import { member, numericOf, stringOf } from "./items.js";
import type { Item } from "./items.js";

export interface BodyDedupConfig {
  maxEntries: number;
  maxEstimatedCacheBytes: number;
  minBodyBytes: number;
  mode: "disabled" | "enabled" | "shadow";
  /** Whether bodies of earlier pages in the same tab can be referenced. */
  scope: "page" | "tab";
}
export interface BodySource {
  key: string;
  seqID: number;
}
export interface Session {
  recordingID: string;
  sessionID: number;
}

export const defaultDedup: BodyDedupConfig = {
  maxEntries: 4096,
  maxEstimatedCacheBytes: 5_242_880,
  minBodyBytes: 512,
  mode: "enabled",
  scope: "page",
};
const whole = (value: Item, minimum: number, fallback: number) => {
  const number = numericOf(value);
  return Number.isInteger(number) && number !== undefined && number >= minimum
    ? number
    : fallback;
};
export const readDedupConfig = (value: Item): BodyDedupConfig => {
  const mode = stringOf(member(value, "mode"));
  return {
    maxEntries: whole(member(value, "maxEntries"), 1, defaultDedup.maxEntries),
    maxEstimatedCacheBytes: whole(
      member(value, "maxEstimatedCacheBytes"),
      1,
      defaultDedup.maxEstimatedCacheBytes
    ),
    minBodyBytes: whole(
      member(value, "minBodyBytes"),
      0,
      defaultDedup.minBodyBytes
    ),
    mode: mode === "enabled" || mode === "shadow" ? mode : "disabled",
    scope: member(value, "scope") === "tab" ? "tab" : "page",
  };
};
export const sameDedupConfig = (
  left: BodyDedupConfig,
  right: BodyDedupConfig
) => JSON.stringify(left) === JSON.stringify(right);

const scopeOf = ({ recordingID, sessionID }: Session) =>
  `${recordingID}/${sessionID}`;
/** Two independent 32-bit hashes make accidental matches of long bodies implausible. */
const fingerprint = (bytes: Uint8Array) => {
  let first = 5381;
  let second = 52_711;
  for (const byte of bytes) {
    first = (Math.imul(first, 33) + byte) % 4_294_967_296;
    second = (Math.imul(second, 65_599) + byte) % 4_294_967_296;
  }
  return [first, second]
    .map((hash) => hash.toString(36).padStart(7, "0"))
    .join("");
};
const encoder = new TextEncoder();
const noStats = {
  emittedReferences: 0,
  estimatedBytesSaved: 0,
  evictions: 0,
  peakEstimatedCacheBytes: 0,
  seededSources: 0,
  unacknowledgedDuplicates: 0,
  wouldDeduplicate: 0,
};

/** Remember sent network bodies so that a repeated body is sent as a reference. */
export const createBodyDedup = () => {
  let config = defaultDedup;
  const sources = new Map<string, { scope: string; seqID: number }>();
  let acknowledged: { scope: string; seqID: number } | undefined;
  let cacheBytes = 0;
  let counts = { ...noStats };
  const reset = () => {
    sources.clear();
    acknowledged = undefined;
    cacheBytes = 0;
    counts = { ...noStats };
  };
  const store = (key: string, entry: { scope: string; seqID: number }) => {
    const size = key.length * 2;
    if (size > config.maxEstimatedCacheBytes) {
      return false;
    }
    for (const oldest of sources.keys()) {
      const fits =
        sources.size < config.maxEntries &&
        cacheBytes + size <= config.maxEstimatedCacheBytes;
      if (fits) {
        break;
      }
      sources.delete(oldest);
      cacheBytes -= oldest.length * 2;
      counts.evictions += 1;
    }
    sources.set(key, entry);
    cacheBytes += size;
    counts.peakEstimatedCacheBytes = Math.max(
      counts.peakEstimatedCacheBytes,
      cacheBytes
    );
    return true;
  };
  const acknowledge = (session: Session, seqID: number) => {
    const scope = scopeOf(session);
    const previous = acknowledged?.scope === scope ? acknowledged.seqID : 0;
    acknowledged = { scope, seqID: Math.max(previous, seqID) };
  };
  return {
    acknowledge,
    get config() {
      return config;
    },
    configure(next: BodyDedupConfig) {
      if (!sameDedupConfig(config, next)) {
        config = next;
        reset();
      }
    },
    /** Look up a serialized body. The reference is set once its source has arrived. */
    find(
      kind: "request" | "response",
      body: string,
      seqID: number,
      session: Session
    ) {
      if (config.mode === "disabled") {
        return;
      }
      const bytes = encoder.encode(body);
      if (bytes.length < config.minBodyBytes) {
        return;
      }
      const key = `${kind === "request" ? "q" : "s"}:${bytes.length}:${fingerprint(bytes)}`;
      const scope = scopeOf(session);
      const known = sources.get(key);
      if (known?.scope === scope) {
        // Move the entry to the end, because the oldest entries are evicted first.
        sources.delete(key);
        sources.set(key, known);
        const isAcknowledged =
          acknowledged?.scope === scope && known.seqID < acknowledged.seqID;
        if (!isAcknowledged) {
          counts.unacknowledgedDuplicates += 1;
        }
        return {
          reference: isAcknowledged ? known.seqID : undefined,
          source: { key, seqID: known.seqID },
        };
      }
      if (known) {
        sources.delete(key);
        cacheBytes -= key.length * 2;
      }
      return store(key, { scope, seqID })
        ? { reference: undefined, source: { key, seqID } }
        : undefined;
    },
    /** Count a repeated body whose reference is shorter. True means that it is used. */
    recordDuplicate(saved: number) {
      counts.wouldDeduplicate += 1;
      counts.estimatedBytesSaved += saved;
      if (config.mode !== "enabled") {
        return false;
      }
      counts.emittedReferences += 1;
      return true;
    },
    reset,
    /** Restore the sources that an earlier page of this tab sent. */
    seed(session: Session, entries: readonly BodySource[], seqID: number) {
      if (config.mode === "disabled" || config.scope !== "tab") {
        return;
      }
      for (const entry of entries) {
        if (entry.seqID < seqID && !sources.has(entry.key)) {
          const known = { scope: scopeOf(session), seqID: entry.seqID };
          counts.seededSources += store(entry.key, known) ? 1 : 0;
        }
      }
      acknowledge(session, seqID);
    },
    get stats() {
      return {
        ...counts,
        cachedSourceCount: sources.size,
        currentEstimatedCacheBytes: cacheBytes,
      };
    },
  };
};
export type BodyDedup = ReturnType<typeof createBodyDedup>;
