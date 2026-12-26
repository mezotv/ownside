import type { Address } from "./address.js";
import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import type { EventLog } from "./events.js";
import type { createHub } from "./hub.js";
import type { Identity } from "./identity.js";
import type { Metadata } from "./metadata.js";
import type { SignedMetadata } from "./signed-metadata.js";
import type { Store, TabStore } from "./store.js";
import type { Topics } from "./topics.js";
import type { Tracer } from "./tracer.js";

export type Report = (message: string, error?: Error) => void;
export type Hub = ReturnType<typeof createHub<Topics>>;

/** What every part of the client works with. */
export interface Context {
  address: Address;
  apiKey: string;
  config: Config;
  consent: ConsentTiers;
  events: EventLog;
  /** The address of the server that takes data. */
  host: string;
  hub: Hub;
  identity: Identity;
  metadata: Metadata;
  report: Report;
  signal: AbortSignal;
  signed: SignedMetadata;
  store: Store;
  tabStore: TabStore;
  tracer: Tracer;
}
export const errorOf = <Thrown>(thrown: Thrown) =>
  thrown instanceof Error ? thrown : new Error(String(thrown));
