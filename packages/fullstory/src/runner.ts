import type { Value } from "@ownside/core/values";

import type { Call, EventEntry } from "./api-types.js";
import type { Session } from "./session-link.js";

/** The recording that commands of the page work with. */
export interface RunningPage {
  readonly session: Session | undefined;
  /** Let the page show the element that embeds this session. Frames leave it to the page. */
  embed?: (element: Element) => void;
  flush: () => Promise<void>;
  nodeId: (node: Value | Node) => number;
  record: (event: EventEntry) => void;
  stop: (reason: number) => void;
}

/** Runs commands for a page, or for a page in a frame of another recording. */
export interface Runner {
  readonly page: RunningPage | undefined;
  run: (call: Call) => void;
  session: (format?: Value) => Value;
  /** The page around a frame keeps the cookies. */
  setCookie?: (name: string, value: string) => void;
}
