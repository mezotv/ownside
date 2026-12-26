import type { Fields } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Start } from "./messages.js";
import type { Settings } from "./settings.js";
import type { SnapshotDefinition } from "./snapshots.js";
import type {
  TransformerFunction,
  TransformerPipeline,
} from "./transformers.js";

export interface EventSource extends Fields {
  name: string;
  platform?: string;
  version?: string;
}
/** What an adapter can use. The names are Heap's. */
export interface AdapterDependencies {
  addPageviewProperties: (properties: Fields) => void;
  addTransformerFn: (
    name: string,
    transform: TransformerFunction,
    pipeline?: TransformerPipeline,
    isAsync?: boolean
  ) => void;
  createNewPageview: (start?: Start) => void;
  createNewSessionIfNeeded: () => void;
  flushEventQueue: () => void;
  flushQueueOnUnload: () => void;
  getConfig: () => Settings;
  getSessionMetadata: () => Fields;
  getSnapshotDefinitions: (
    type: string,
    target: string
  ) => SnapshotDefinition[] | undefined;
  getSnapshotProperties: (
    definitions: readonly SnapshotDefinition[] | undefined,
    event?: Event
  ) => Fields;
  logger: Logger;
  markAdapterAsResolved: (name: string) => void;
  onReady: (task: () => void) => void;
  /** Report a DOM event under its own type. */
  queueCustomEvent: (event: Event) => void;
  setReferrer: (url: string) => void;
  track: (
    event: string,
    properties?: Fields,
    source?: string | EventSource
  ) => void;
  updateLastEventTime: (time: number) => void;
}
