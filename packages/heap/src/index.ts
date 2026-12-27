import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { EventSource } from "./adapter-dependencies.js";
import { createHeapApi } from "./api.js";
import type { PageviewOptions } from "./api.js";
import type { AutocaptureScope } from "./autocapture.js";
import { forgetStored } from "./forget.js";
import { defaultServerConfig } from "./settings.js";
import type { HeapOptions, HeapServerConfig } from "./settings.js";

export type {
  AdapterDependencies,
  EventSource,
} from "./adapter-dependencies.js";
export type { Adapter, AdapterFunction, AdapterOptions } from "./adapters.js";
export type { PageviewOptions, PathLifespan } from "./api.js";
export type { AutocaptureScope } from "./autocapture.js";
export type { HeapGlobal, HeapQueue, ReadyCallback } from "./global.js";
export { installHeap } from "./install.js";
export type { HeapInstallation, HeapInstallOptions } from "./install.js";
export type { LogLevel } from "./logger.js";
export type { Message, MessageType, PageDetails } from "./messages.js";
export type {
  ContentsquareSettings,
  HeapOptions,
  HeapServerConfig,
  Integration,
  TagStatus,
} from "./settings.js";
export type {
  SnapshotDefinition,
  SnapshotFunction,
  SnapshotSettings,
} from "./snapshots.js";
export type {
  Transformer,
  TransformerFunction,
  TransformerPipeline,
} from "./transformers.js";

export interface HeapClientOptions extends HeapOptions {
  /** Report clicks, changes and submitted forms. Off by default. */
  autocapture?: AutocaptureScope;
  /** False means that the visitor has not agreed yet. Nothing is sent, stored or deleted. */
  consent?: boolean;
  /** The environment ID of your Heap project. */
  envId: string;
  /** The settings that Heap's `heap_config.js` holds for the environment. */
  serverConfig?: HeapServerConfig;
  /** Reports about the library itself. Off by default. */
  telemetry?: boolean;
}

/** Create a Heap client without adding anything to `window.heap`. */
export const createHeap = ({
  autocapture = false,
  consent = true,
  envId,
  serverConfig = defaultServerConfig,
  telemetry = false,
  ...options
}: HeapClientOptions) => {
  if (!envId) {
    throw new TypeError("Expected a Heap environment ID");
  }
  let current: ReturnType<typeof createHeapApi> | undefined;
  const gate = consentGate((signal) => {
    current = createHeapApi({ autocapture, isTelemetryOn: telemetry, signal });
    current.heap.init(envId, options, serverConfig);
  });
  const handle = {
    addUserProperties: (properties: Fields) =>
      current?.heap.addUserProperties(properties),
    /** Every method of `window.heap`, or undefined while consent is denied. */
    get client() {
      return current?.heap;
    },
    /** Start or stop Heap. Withdrawal deletes what it stored, also on earlier pages. */
    consent(granted: boolean) {
      if (!granted) {
        current?.engine.forget();
        current = undefined;
        forgetStored(envId);
      }
      gate.consent(granted);
    },
    /** Stop all work. The visitor and unsent messages stay for the next visit. */
    dispose() {
      gate.dispose();
      current = undefined;
    },
    /** Send waiting events now. */
    async flush() {
      await current?.engine.flush();
    },
    identify: (identity: string | number) => current?.heap.identify(identity),
    resetIdentity: () => current?.heap.resetIdentity(),
    track(event: string, properties?: Fields, source?: string | EventSource) {
      current?.heap.track(event, properties, source);
    },
    trackPageview: (details?: PageviewOptions) =>
      current?.heap.trackPageview(details),
  };
  gate.consent(consent);
  return handle;
};
export type HeapClient = ReturnType<typeof createHeap>;
