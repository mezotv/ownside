import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { AutocaptureScope } from "./collectors.js";
import { eraseVisitor } from "./erase.js";
import type { Host, PxFunction } from "./global.js";
import { startPx } from "./instance.js";
import type { SessionRecorder } from "./session-recording.js";
import type { PxConfig } from "./settings.js";

export interface GainsightPxInstallOptions {
  /**
   * Report clicks, choices and submitted forms. Off by default. Pass a selector to
   * limit it to a part of the page.
   */
  autocapture?: AutocaptureScope;
  /** Used when the page has not set `aptrinsic.c`. */
  config?: PxConfig;
  /**
   * False means that nobody has decided yet. Nothing is sent, stored or deleted, and
   * the queue of the page waits for `consent(true)`.
   */
  consent?: boolean;
  /** Used when the page has not set `aptrinsic.p`. */
  productKey?: string;
  /**
   * Records sessions when the account and `enableSessionRecording` ask for it. Pass
   * `record` of `@ownside/replay/record`. Without it nothing is recorded.
   */
  recorder?: SessionRecorder;
}
export interface GainsightPxInstallation {
  /**
   * Start or stop PX. False also deletes what PX keeps in the browser, even after
   * `dispose()`.
   */
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
const installations = createRegistry<Host, GainsightPxInstallation>();

/** A function that keeps calls until PX is ready, as the snippet of PX creates. */
const createStub = () => {
  const stub: PxFunction = (...values) => {
    const queue = stub.q ?? [];
    queue.push(values);
    stub.q = queue;
  };
  return stub;
};

/** Take over the queue of the PX snippet and expose `window.aptrinsic`. */
export const installGainsightPx = (options: GainsightPxInstallOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): GainsightPxInstallation => {
    if (host.aptrinsic?.init) {
      throw new TypeError("Gainsight PX is already installed");
    }
    const { autocapture = false, consent = true } = options;
    const stub = host.aptrinsic ?? createStub();
    const restore = host.aptrinsic
      ? undefined
      : exposeGlobal(host, "aptrinsic", stub);
    let current: ReturnType<typeof startPx> | undefined;
    let wasGranted = false;
    /** How many waiting calls a refusal leaves for the first grant. */
    let kept: number | undefined;
    const configuration = () => ({ ...options.config, ...stub.c });
    const gate = consentGate((signal) => {
      const product = stub.p ?? options.productKey;
      if (!product) {
        throw new TypeError("Expected a Gainsight PX product key");
      }
      if (kept !== undefined) {
        // Nobody agreed to what the page called after the refusal.
        stub.q?.splice(kept);
        kept = undefined;
      }
      wasGranted = true;
      let undo: (() => void) | undefined;
      current = startPx({
        autocapture,
        config: configuration(),
        onChange(call) {
          undo ??= exposeGlobal(host, "aptrinsic", call);
          call.init = true;
        },
        product,
        queue: () => stub.q,
        recorder: options.recorder,
        signal,
      });
      signal.addEventListener("abort", () => undo?.(), { once: true });
    });
    if (consent) {
      gate.consent(true);
    }
    return {
      consent(granted) {
        if (!granted) {
          kept = wasGranted ? 0 : (kept ?? stub.q?.length ?? 0);
        }
        gate.consent(granted);
        if (!granted) {
          current = undefined;
          eraseVisitor(configuration());
        }
      },
      dispose() {
        gate.dispose();
        current = undefined;
        restore?.();
      },
      async flush() {
        await current?.px.flush();
      },
    };
  });
};
