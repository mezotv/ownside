import { gzip } from "@ownside/replay/compress";
import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

import { gzipSync } from "./gzip.js";
import { listOf, recordOf, stringify } from "./values.js";
import type { Properties, Value } from "./values.js";

const interactions = new Set<number>([
  IncrementalSource.MouseMove,
  IncrementalSource.MouseInteraction,
  IncrementalSource.Scroll,
  IncrementalSource.ViewportResize,
  IncrementalSource.Input,
  IncrementalSource.TouchMove,
  IncrementalSource.MediaInteraction,
  IncrementalSource.Drag,
]);
/** Whether the visitor caused an event, as opposed to the page. */
export const isInteraction = (event: ReplayEvent) =>
  (event.type === EventType.IncrementalSnapshot &&
    interactions.has(event.data.source)) ||
  (event.type === EventType.Custom && event.data.tag === "$user_activity");

/** Whether later events cannot be played without this one. */
export const changesPage = (event: ReplayEvent) =>
  event.type === EventType.FullSnapshot ||
  event.type === EventType.Meta ||
  (event.type === EventType.IncrementalSnapshot &&
    event.data.source !== IncrementalSource.CanvasMutation);

export interface EncodedEvent {
  event: Properties;
  size: number;
}
const propertiesOf = (event: ReplayEvent): Properties =>
  Object.fromEntries(Object.entries(event));
const sizeOf = (value: Properties) => new Blob([stringify(value)]).size;
const plain = (event: ReplayEvent): EncodedEvent => {
  const value = propertiesOf(event);
  return { event: value, size: sizeOf(value) };
};

/** PostHog reads compressed parts as text with one character per byte. */
const binaryText = (bytes: Uint8Array) => {
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 8192) {
    parts.push(String.fromCodePoint(...bytes.subarray(start, start + 8192)));
  }
  return parts.join("");
};
const packSync = (text: string) => binaryText(gzipSync(text));
const packAsync = async (text: string) => binaryText(await gzip(text));

const mutationParts = ["texts", "attributes", "removes", "adds"];
const partsOf = (event: ReplayEvent): string[] | undefined => {
  if (event.type !== EventType.IncrementalSnapshot) {
    return;
  }
  const { source } = event.data;
  if (source === IncrementalSource.Mutation) {
    return mutationParts;
  }
  return source === IncrementalSource.StyleSheetRule
    ? ["adds", "removes"]
    : undefined;
};
const isLarge = (event: ReplayEvent) =>
  event.type === EventType.FullSnapshot || partsOf(event) !== undefined;

const estimate = (event: Properties): EncodedEvent => ({
  event,
  size: JSON.stringify(event).length,
});
const packed = (
  event: ReplayEvent,
  texts: readonly (string | undefined)[]
): EncodedEvent => {
  const parts = partsOf(event);
  const source = propertiesOf(event);
  const data: Value = parts
    ? {
        ...recordOf(source.data),
        ...Object.fromEntries(parts.map((name, index) => [name, texts[index]])),
      }
    : texts[0];
  return estimate({ ...source, cv: "2024-10", data });
};
const pack = <Result>(event: ReplayEvent, using: (text: string) => Result) => {
  const { data } = propertiesOf(event);
  const parts = partsOf(event);
  const values = parts ? parts.map((name) => recordOf(data)[name]) : [data];
  return values.map((value) =>
    value === undefined ? undefined : using(stringify(value))
  );
};

/** Compress the parts of an event that can be large. */
export const encodeEvent = async (
  event: ReplayEvent,
  compress: boolean
): Promise<EncodedEvent> => {
  if (!compress || !isLarge(event)) {
    return plain(event);
  }
  try {
    return packed(event, await Promise.all(pack(event, packAsync)));
  } catch {
    return plain(event);
  }
};
/** Compress in this task, because the page may be about to go away. */
export const encodeNow = (
  event: ReplayEvent,
  compress: boolean
): EncodedEvent => {
  if (!compress || !isLarge(event)) {
    return plain(event);
  }
  return packed(event, pack(event, packSync));
};
export const needsCompression = isLarge;

/** Limit what one console message adds to the recording. */
export const shortenConsole = (event: ReplayEvent): ReplayEvent => {
  if (
    event.type !== EventType.Plugin ||
    event.data.plugin !== "rrweb/console@1"
  ) {
    return event;
  }
  // SAFETY: JSON values are a subset of the values that these helpers read.
  const payload = recordOf(event.data.payload as Value);
  const values = listOf(payload.payload);
  const shown = values
    .slice(0, 10)
    .map(String)
    .map((text) =>
      text.length > 2000 ? `${text.slice(0, 2000)}...[truncated]` : text
    );
  if (values.length > 10) {
    shown.push("...[truncated]");
  }
  return {
    ...event,
    data: {
      ...event.data,
      // SAFETY: Texts replaced the only values that changed.
      payload: {
        ...recordOf(payload),
        payload: shown,
      } as typeof event.data.payload,
    },
  };
};
