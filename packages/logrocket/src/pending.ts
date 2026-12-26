import type { EncodedEvent } from "./encoder.js";
import { arrayOf, member, numericOf, stringOf } from "./items.js";
import type { Item } from "./items.js";

interface PendingRecording {
  buffers: Uint8Array[];
  recordingID: string;
  sessionID: number;
  types: string[];
}
export interface StoredRecording {
  buffers: string[];
  recordingID: string;
  sessionID: number;
  types: string[];
}
interface RecordingKey {
  recordingID: string;
  sessionID: number;
}

const urgent = new Set([
  "ConditionalRecordingConfirmation",
  "CustomEvent",
  "Identify",
  "Metadata",
  "browser.DeadClick",
  "browser.FrustratingNetworkEvent",
  "browser.InputChangeEvent",
  "browser.InputEvent",
  "browser.MouseEvent",
  "browser.NPSEvent",
  "browser.NavigationEvent",
  "browser.PIIExposureEvent",
  "browser.ScrollEvent",
  "browser.UTMParamsEvent",
  "browser.UnloadEvent",
  "core.Exception",
  "error.Truncated",
  "guide.GuideStateChanged",
]);
const isUrgent = (type: string) =>
  urgent.has(type) || type.startsWith("filter.");
const isBackground = (type: string) =>
  type === "DebugLog" ||
  type.startsWith("performance.") ||
  type.startsWith("metrics.");

/** Join buffers from the start of a list until the next one would exceed the limit. */
const join = (
  buffers: readonly Uint8Array[],
  limit: number,
  alwaysFirst: boolean
) => {
  const taken: Uint8Array[] = [];
  let size = 0;
  for (const buffer of buffers) {
    const isAllowed = alwaysFirst && taken.length === 0;
    if (!isAllowed && size + buffer.length > limit) {
      break;
    }
    taken.push(buffer);
    size += buffer.length;
  }
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const buffer of taken) {
    bytes.set(buffer, position);
    position += buffer.length;
  }
  return { bytes, count: taken.length };
};
const sizeOf = (buffers: readonly Uint8Array[]) =>
  buffers.reduce((sum, { length }) => sum + length, 0);
const toText = (bytes: Uint8Array) => {
  let text = "";
  for (const byte of bytes) {
    text += String.fromCodePoint(byte);
  }
  return text;
};

/** Encoded events that the server has not acknowledged, grouped by recording session. */
export const createPending = () => {
  let recordings: PendingRecording[] = [];
  const find = ({ recordingID, sessionID }: RecordingKey) =>
    recordings.find(
      (entry) =>
        entry.recordingID === recordingID && entry.sessionID === sessionID
    );
  const oldest = () => recordings.find(({ buffers }) => buffers.length > 0);
  return {
    add({ bytes, session, type }: EncodedEvent) {
      let entry = find(session);
      if (!entry) {
        const { recordingID, sessionID } = session;
        entry = { buffers: [], recordingID, sessionID, types: [] };
        recordings.push(entry);
      }
      entry.buffers.push(bytes);
      entry.types.push(type);
    },
    clear(session?: RecordingKey) {
      const removed = session && find(session);
      recordings = session
        ? recordings.filter((entry) => entry !== removed)
        : [];
    },
    /** Drop events that were delivered. */
    confirm(session: RecordingKey, count: number) {
      const entry = find(session);
      entry?.buffers.splice(0, count);
      entry?.types.splice(0, count);
    },
    get count() {
      return recordings.reduce((sum, { buffers }) => sum + buffers.length, 0);
    },
    get hasSeveral() {
      return recordings.filter(({ buffers }) => buffers.length > 0).length > 1;
    },
    get hasUrgent() {
      return oldest()?.types.some(isUrgent) ?? false;
    },
    get isBackgroundOnly() {
      return oldest()?.types.every(isBackground) ?? false;
    },
    /** Read events that an earlier page of this tab stored. */
    restore(stored: Item) {
      recordings = arrayOf(stored).flatMap((entry) => {
        const buffers = arrayOf(member(entry, "buffers")).flatMap((text) => {
          const value = stringOf(text);
          return value === undefined
            ? []
            : [
                Uint8Array.from(
                  value,
                  (character) => character.codePointAt(0) ?? 0
                ),
              ];
        });
        const recordingID = stringOf(member(entry, "recordingID"));
        const sessionID = numericOf(member(entry, "sessionID"));
        const types = arrayOf(member(entry, "types")).map(String);
        return recordingID === undefined || sessionID === undefined
          ? []
          : [{ buffers, recordingID, sessionID, types }];
      });
      return recordings.at(-1)?.buffers.length ?? -1;
    },
    get size() {
      return recordings.reduce((sum, { buffers }) => sum + sizeOf(buffers), 0);
    },
    sizes() {
      const sizes: Record<string, number> = {};
      const entry = oldest();
      for (const [index, buffer] of (entry?.buffers ?? []).entries()) {
        const type = entry?.types[index] ?? "";
        sizes[type] = (sizes[type] ?? 0) + buffer.length;
      }
      return sizes;
    },
    store: (): StoredRecording[] =>
      recordings.map((entry) => ({
        ...entry,
        buffers: entry.buffers.map(toText),
      })),
    /** The next events to send, which can be one event that exceeds the limit alone. */
    take(limit: number, alwaysFirst = true) {
      const entry = oldest();
      if (!entry) {
        return;
      }
      const { recordingID, sessionID } = entry;
      const { bytes, count } = join(entry.buffers, limit, alwaysFirst);
      return count > 0
        ? { bytes, count, session: { recordingID, sessionID } }
        : undefined;
    },
  };
};
export type Pending = ReturnType<typeof createPending>;
