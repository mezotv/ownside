import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import type { RudderAnalytics } from "./api.js";
import type { QueuedCall } from "./calls.js";
import { createClient } from "./client.js";
import type { LoadCall, RudderStackClient } from "./client.js";
import type { IntegrationClass } from "./destinations.js";
import type { RudderStackLoadOptions } from "./options.js";

export type { RudderAnalytics } from "./api.js";
export type { RudderStackClient } from "./client.js";
export type {
  CustomIntegration,
  Integration,
  IntegrationAnalytics,
  IntegrationClass,
  IntegrationClient,
  IntegrationDetails,
  IntegrationEvent,
} from "./destinations.js";
export type {
  ConsentManagementOptions,
  ConsentOptions,
  QueueOptions,
  RudderStackLoadOptions,
  SessionOptions,
  StorageOptions,
} from "./options.js";

interface PageOptions {
  /** Consent. It defaults to granted. */
  consent?: boolean;
  /** Integration classes by the display name of the destination. */
  deviceIntegrations?: Readonly<Record<string, IntegrationClass>>;
}
export interface RudderStackOptions
  extends PageOptions, RudderStackLoadOptions {
  dataPlaneUrl: string;
  writeKey: string;
}
export type InstallOptions = Partial<RudderStackOptions>;

/** Send events to RudderStack from your own code. */
export const createRudderStack = ({
  consent = true,
  dataPlaneUrl,
  deviceIntegrations = {},
  writeKey,
  ...loadOptions
}: RudderStackOptions): RudderStackClient =>
  createClient({
    consent,
    deviceIntegrations,
    load: [writeKey, dataPlaneUrl, loadOptions],
  });

interface RudderStackPage {
  rudderanalytics?: QueuedCall[] | RudderAnalytics;
}
const registry = installations<Window, RudderStackClient>();

/** Serve an existing RudderStack snippet without its remote script. */
export const installRudderStack = ({
  consent = true,
  dataPlaneUrl,
  deviceIntegrations = {},
  writeKey,
  ...loadOptions
}: InstallOptions = {}): RudderStackClient =>
  installOnce(registry, window, () => {
    // SAFETY: The name belongs to the vendor and holds its queue or client.
    const page = window as RudderStackPage;
    const stub = page.rudderanalytics;
    const queued = Array.isArray(stub) ? [...stub] : [];
    const index = queued.findIndex((call) => call?.[0] === "load");
    // SAFETY: The load call checks its arguments again.
    const [, ...given] = (
      index === -1 ? [] : (queued.splice(index, 1)[0] ?? [])
    ) as [string?, ...Partial<LoadCall>];
    const [key = "", address = "", own] = given;
    const load: LoadCall = [
      writeKey ?? key,
      dataPlaneUrl ?? address,
      { ...own, ...loadOptions },
    ];
    return createClient({
      consent,
      deviceIntegrations,
      expose: (analytics) => exposeGlobal(page, "rudderanalytics", analytics),
      load: writeKey || given.length > 0 ? load : undefined,
      queued,
    });
  });
