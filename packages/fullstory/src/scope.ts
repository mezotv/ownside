import type { Value } from "@ownside/core/values";

import type { Environment } from "./environment.js";
import type { RecordedEvent } from "./events.js";
import type { FrameHost } from "./frame-host.js";
import type { Messages } from "./messages.js";
import type { Mutations } from "./mutations.js";
import type { NodeRecord, Tree } from "./nodes.js";
import type { FramePlace } from "./queue.js";
import type { ResourceUploader } from "./resources.js";
import type { TaskQueue } from "./schedule.js";
import type { Scrubber } from "./scrub.js";
import type { Settings } from "./settings.js";
import type { Sizes } from "./sizes.js";
import type { UrlIds } from "./url-ids.js";
import type { View } from "./view.js";

/** What the frames of a page view share. */
export interface PageContext {
  /** Whether the visitor agreed to be recorded in full. */
  readonly consent: boolean;
  environment: Environment;
  frames: FrameHost;
  idle: TaskQueue;
  measure: TaskQueue;
  messages: Messages;
  resources: ResourceUploader;
  /** Send what was recorded, because the page may not come back. */
  save: () => void;
  settings: Settings;
  /** End this page view and start another one. */
  split: (reason: number) => void;
}

/** What the watchers of one window work with. */
export interface Scope {
  mutations: Mutations;
  page: PageContext;
  /** Undo something when the recording stops. */
  cleanup: (restore: () => void) => void;
  /** Run before each batch of events. */
  collect: (collector: () => void) => void;
  /** Failures of the recorder must not reach the page. */
  guard: (task: () => void) => void;
  /** See each event of the page before it is kept. */
  intercept: (listener: (event: RecordedEvent) => void) => void;
  listen: (
    target: EventTarget,
    types: readonly string[],
    handler: (event: Event) => void
  ) => void;
  /** The window is the page itself and not a frame. */
  readonly isTop: boolean;
  /** The place of a frame in the recording. */
  readonly place: Required<FramePlace> | undefined;
  record: (kind: number, args: Value[], resolve?: () => Value[]) => void;
  scrub: Scrubber;
  signal: AbortSignal;
  sizes: Sizes;
  tree: Tree;
  urlIds: UrlIds;
  view: View;
}

export interface Watcher {
  /** A node joined the recording. */
  onAdd?: (record: NodeRecord) => void;
  /** The attributes of a recorded element changed. */
  onAttributes?: (record: NodeRecord) => void;
  /** The page has loaded, or the recording ends before that. */
  onLoad?: () => void;
  onRemove?: (record: NodeRecord) => void;
  /** Write what is still waiting, because the recording stops. */
  finish?: () => void;
}
export type CreateWatcher = (scope: Scope) => Watcher | undefined;
