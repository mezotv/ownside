import type { Label } from "../types.js";

/** Matomo's numbers for what happened on a page. */
export const kinds = {
  click: 2,
  css: 13,
  document: 5,
  elementScroll: 12,
  heatmapDocument: 8,
  mutation: 6,
  otherInput: 10,
  pointer: 1,
  recordingId: 7,
  resize: 4,
  scroll: 3,
  stop: 11,
  text: 9,
} as const;

/** One event. The order of its members is the order in the request. */
export type RecordedEvent = readonly (readonly [string, Label])[];
/** Heatmaps and session recordings do not need the same events. */
export type Audience = "both" | "heatmap" | "session";
export type Recorder = (audience: Audience, event: RecordedEvent) => void;

export const memberOf = (event: RecordedEvent, name: string) =>
  event.find(([key]) => key === name)?.[1];
export const encodeEvents = (events: readonly RecordedEvent[]) =>
  events
    .flatMap((event, index) =>
      event.map(
        ([name, value]) =>
          `&hsr_ev[${index}][${name}]=${encodeURIComponent(value)}`
      )
    )
    .join("");
