import { readStorage, writeStorage } from "@ownside/core/storage";

import type { EncodedEvent } from "./replay-events.js";
import { isNumber, isRecord, listOf, parseJson, recordOf } from "./values.js";
import type { Properties } from "./values.js";

/** Send the buffer before it grows past this size. */
export const bufferLimit = 943_718.4;
/** Split a buffer above this size over several events. */
const chunkLimit = 6_606_028.8;

export interface ReplayBuffer {
  sessionId: string;
  windowId: string;
  size: number;
  data: Properties[];
  sizes: number[];
}

export const emptyBuffer = (
  sessionId: string,
  windowId: string
): ReplayBuffer => ({ data: [], sessionId, size: 0, sizes: [], windowId });

const total = (sizes: readonly number[]) => {
  let sum = 0;
  for (const size of sizes) {
    sum += size;
  }
  return sum;
};
const part = (buffer: ReplayBuffer, from: number, to?: number) => {
  const sizes = buffer.sizes.slice(from, to);
  return {
    ...buffer,
    data: buffer.data.slice(from, to),
    size: total(sizes),
    sizes,
  };
};
export const splitBuffer = (buffer: ReplayBuffer): ReplayBuffer[] => {
  if (buffer.size < chunkLimit || buffer.data.length < 2) {
    return [buffer];
  }
  const middle = Math.floor(buffer.data.length / 2);
  return [part(buffer, 0, middle), part(buffer, middle)].flatMap(splitBuffer);
};
/** Keep only what follows the last page description. */
export const sinceLastPage = (buffer: ReplayBuffer) => {
  const start = buffer.data.findLastIndex(({ type }) => type === 4);
  return start === -1
    ? emptyBuffer(buffer.sessionId, buffer.windowId)
    : part(buffer, start);
};
export const wouldOverflow = (buffer: ReplayBuffer, { size }: EncodedEvent) =>
  buffer.size + size + 2 + buffer.data.length > bufferLimit;

export const addTo = (buffer: ReplayBuffer, { event, size }: EncodedEvent) => {
  buffer.data.push(event);
  buffer.sizes.push(size);
  buffer.size += size;
};
const timeAt = (buffer: ReplayBuffer, index: number) => {
  const time = buffer.data.at(index)?.timestamp;
  return isNumber(time) ? time : undefined;
};
export const bufferTimes = (buffer: ReplayBuffer) => ({
  first: timeAt(buffer, 0),
  last: timeAt(buffer, -1),
});

const storageKey = (name: string, token: string) =>
  `ph_replay_pending_buffer_${JSON.stringify([name || token, token])}`;
/** Carry a short recording over to the next page of the same tab. */
export const storeBuffer = (
  name: string,
  token: string,
  buffer?: ReplayBuffer
) =>
  writeStorage(
    "sessionStorage",
    storageKey(name, token),
    buffer && buffer.data.length > 0 && buffer.size <= bufferLimit
      ? JSON.stringify(buffer)
      : null
  );
export const takeBuffer = (
  name: string,
  token: string,
  { sessionId, windowId }: Pick<ReplayBuffer, "sessionId" | "windowId">
): ReplayBuffer | undefined => {
  const saved = recordOf(
    parseJson(readStorage("sessionStorage", storageKey(name, token)))
  );
  storeBuffer(name, token);
  const data = listOf(saved.data).filter(isRecord);
  const sizes = listOf(saved.sizes).filter(isNumber);
  return data.length > 0 &&
    data.length === sizes.length &&
    saved.sessionId === sessionId &&
    saved.windowId === windowId
    ? { data, sessionId, size: total(sizes), sizes, windowId }
    : undefined;
};
