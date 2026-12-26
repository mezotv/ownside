import { EventType } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

const encoder = new TextEncoder();
const largestPart = 4 * 1024 * 1024;
const largestBuffer = 8 * 1024 * 1024;
const largestRecording = 48 * 1024 * 1024;
const separator = 2;

export interface StoredEvent {
  bytes: number;
  json: string;
  path: string;
  timestamp: number;
  type: ReplayEvent["type"];
}
export type Rejection = "backlog_limit" | "event_too_large" | "size_limit";

export const joinEvents = (events: StoredEvent[]) =>
  `[${events.map(({ json }) => json).join(",")}]`;
export const hasSnapshot = (events: StoredEvent[]) =>
  events.some(({ type }) => type === EventType.FullSnapshot);

/** Hold serialized events until they are uploaded, within the limits of the API. */
export const createBuffer = () => {
  let accepted = 0;
  let bytes = 0;
  let events: StoredEvent[] = [];
  let rejection: Rejection | undefined;
  const clear = () => {
    bytes = 0;
    events = [];
  };
  return {
    get bytes() {
      return bytes;
    },
    clear,
    get events() {
      return events;
    },
    get isTooLargeForOnePart() {
      return bytes > largestPart;
    },
    push(event: ReplayEvent, path: string) {
      const json = JSON.stringify(event);
      const size = encoder.encode(json).byteLength;
      const added = size + separator;
      rejection = undefined;
      if (added > largestPart) {
        rejection = "event_too_large";
      } else if (accepted + added > largestRecording) {
        rejection = "size_limit";
      } else if (bytes + added > largestBuffer) {
        rejection = "backlog_limit";
      }
      if (rejection) {
        return false;
      }
      const { timestamp, type } = event;
      events.push({ bytes: size, json, path, timestamp, type });
      accepted += added;
      bytes += added;
      return true;
    },
    get rejection() {
      return rejection;
    },
    reset() {
      clear();
      accepted = 0;
      rejection = undefined;
    },
    /** Remove the next events that belong to one page and fit in one request. */
    take(limit = largestPart, count = 1000) {
      const path = events[0]?.path;
      let size = separator;
      let taken = 0;
      for (const event of events) {
        size += event.bytes + (taken ? 1 : 0);
        if (
          taken >= count ||
          size > Math.min(limit, largestPart) ||
          event.path !== path
        ) {
          break;
        }
        taken += 1;
      }
      const part = events.splice(0, taken);
      for (const event of part) {
        bytes -= event.bytes + separator;
      }
      return part;
    },
  };
};
