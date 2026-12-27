import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { createHeapApi } from "./api.js";
import type { AutocaptureScope } from "./autocapture.js";
import { forgetStored } from "./forget.js";
import type { HeapGlobal, HeapQueue, ReadyCallback } from "./global.js";
import type { Host } from "./host.js";
import { defaultServerConfig } from "./settings.js";
import type { HeapOptions, HeapServerConfig } from "./settings.js";

export interface HeapInstallOptions {
  /**
   * Report clicks, changes and submitted forms. Off by default. Pass a selector to
   * limit it to a part of the page.
   */
  autocapture?: AutocaptureScope;
  /**
   * False means that the visitor has not agreed yet. Nothing is sent, stored or
   * deleted, and the queue of the page waits for `consent(true)`.
   */
  consent?: boolean;
  /** Used when the page has not called `heap.init`. */
  envId?: string;
  /** Options for `init` when the page has not called it. */
  options?: HeapOptions;
  /** The settings that Heap's `heap_config.js` holds for the environment. */
  serverConfig?: HeapServerConfig;
  /** Reports about the library itself, as in Heap. On by default. */
  telemetry?: boolean;
}
export interface HeapInstallation {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  /** The object behind `window.heap`, or undefined while consent is denied. */
  readonly heap: HeapGlobal | undefined;
}
const installations = createRegistry<Host, HeapInstallation>();
const isStarted = (value: HeapGlobal | HeapQueue): value is HeapGlobal =>
  "loaded" in value;

/** Take over the queue of Heap's snippet and expose `window.heap`. */
export const installHeap = (options: HeapInstallOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): HeapInstallation => {
    const { heap: found } = host;
    if (found && isStarted(found)) {
      throw new TypeError("Heap is already installed");
    }
    const { autocapture = false, telemetry = true } = options;
    let current: ReturnType<typeof createHeapApi> | undefined;
    /** An `init` call of the page can name another environment. */
    let envId = found?.envId ?? options.envId;
    let calls: ReadyCallback[] | undefined;
    const start = (signal: AbortSignal) => {
      const created = createHeapApi({
        autocapture,
        isTelemetryOn: telemetry,
        signal,
      });
      current = created;
      const { heap, queueCall } = created;
      const restore = exposeGlobal(host, "heap", heap);
      signal.addEventListener("abort", restore, { once: true });
      calls ??= host.heapReadyCb ?? [];
      host.heapReadyCb = [];
      const first = calls.find(({ name }) => name === "init");
      for (const { fn, name } of calls.filter((call) => call !== first)) {
        queueCall(name, fn);
      }
      if (first) {
        first.fn();
      } else if (envId) {
        heap.init(
          envId,
          found?.clientConfig ?? options.options,
          options.serverConfig ?? found?.serverConfig ?? defaultServerConfig
        );
      }
    };
    const gate = consentGate(start);
    if (options.consent !== false) {
      gate.consent(true);
    }
    return {
      consent(granted) {
        if (!granted) {
          envId = current?.engine.envId || envId;
          current?.engine.forget();
          current = undefined;
          forgetStored(envId);
        }
        gate.consent(granted);
      },
      dispose() {
        gate.dispose();
        current = undefined;
      },
      async flush() {
        await current?.engine.flush();
      },
      get heap() {
        return current?.heap;
      },
    };
  });
};
