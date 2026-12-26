import type { Fields } from "@ownside/core/values";

import type { Emitter } from "./emitter.js";
import type { Exclusion } from "./exclusion.js";
import type { Experience } from "./google-analytics.js";
import type { Logger } from "./logger.js";
import type { Observer } from "./observe.js";
import type { Catalog, EventDefinition, PageDefinition } from "./project.js";
import type {
  BanditChoice,
  BehaviorState,
  LayerState,
  PageState,
  PendingEvent,
  PerExperiment,
  Relay,
  TrackerState,
} from "./records.js";
import type { Usage } from "./usage.js";

export interface Applier {
  apply: () => Promise<null> | Promise<void>;
  cancel?: () => void;
  undo?: () => void;
}
/** Moments of an activation that commands can wait for. */
export type Moment =
  | "postActivate"
  | "postViewsActivated"
  | "postVisitorProfileLoad"
  | "preActivate";
/** Parts of the state that are saved for later pages. */
export type Area =
  | "buckets"
  | "decisions"
  | "pending"
  | "profile"
  | "session"
  | "tracker";

export interface Geography {
  ip?: string;
  location?: Fields;
}

/** The connection to storage that several origins share. */
export interface SharedStorage {
  remove: (visitorId: string) => void;
  store: (key: string, value: string) => void;
}

export interface Runtime {
  actions: Record<string, Record<string, Applier>>;
  activation: {
    id: string | null;
    timestamp: number | null;
  };
  apiModules: Map<string, Fields>;
  behavior: BehaviorState;
  buckets: {
    bandits: PerExperiment<BanditChoice>;
    campaigns: Record<string, string>;
    variations: PerExperiment<string>;
  };
  catalog: Catalog;
  /** Click events of the pages that are active now. */
  clicks: EventDefinition[];
  cookies: { age: number; domain: string | null; refresh: boolean };
  decisions: PerExperiment<LayerState>;
  deferred: Record<Moment, (() => void)[]>;
  directives: { disabled: boolean; optOut: boolean; tracking: boolean };
  events: Emitter;
  /** Undefined until the first event asks for the traffic exclusion rules. */
  exclusion: Exclusion | null | undefined;
  /** Decisions that wait for Google Analytics. */
  experiences: Experience[];
  /** Resolves once the visitor's address and location are known. */
  geography: {
    promise: Promise<Geography>;
    resolve: (value: Geography) => void;
  };
  globalTags: Fields;
  /** The project was downloaded, so nothing in it may run as code. */
  readonly isDownloaded: boolean;
  log: Logger;
  observer: Observer;
  pageStates: Record<string, PageState>;
  pending: Record<string, PendingEvent>;
  redirect: {
    campaignId: string | null;
    relay: Relay | null;
    tracked: boolean;
  };
  /** Save an area. Nothing is written before the first activation ends. */
  save: (area?: Area) => void;
  /** Data Platform segments of the visitor, if the application supplies them. */
  segments: string[] | Promise<string[] | undefined> | undefined;
  session: { sessionId: string | null; timestamp: number };
  shared: {
    connection: SharedStorage | null;
    disabled: boolean;
    isLoaded: boolean;
    origins: string[] | null;
  };
  readonly signal: AbortSignal;
  /** Remember unfinished work for flush(). */
  readonly track: (
    work: Promise<boolean> | Promise<null> | Promise<void>
  ) => void;
  tracker: TrackerState;
  usage: Usage;
  visitor: {
    id: string | null;
    metadata: Fields;
    pending: Map<string, Promise<void>>;
    profile: Fields;
  };
}

export const describe = (item: Pick<PageDefinition, "id" | "name">) =>
  item.name ? `"${item.name}" (${item.id})` : `(${item.id})`;

/** Run and forget the work that waited for this moment, while consent lasts. */
export const reach = (runtime: Runtime, moment: Moment) => {
  const waiting = runtime.deferred[moment];
  let task = waiting.shift();
  while (task && !runtime.signal.aborted) {
    task();
    task = waiting.shift();
  }
};

export const isParsed = () => document.readyState !== "loading";
